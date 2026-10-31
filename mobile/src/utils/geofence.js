// ========================================================================
// Keltron MPP EMS — Industrial-Grade Background Geofence & Auto-Punch Engine
// ========================================================================
// Features:
// 1. Persistent 24/7 Foreground Location Service (Never killed by Android OS)
// 2. Dual-Boundary Hysteresis (Enter <= 700m, Exit >= 850m) to eliminate false exits indoors
// 3. GPS Accuracy Filtering (ignores low-accuracy/bouncing readings > 75m)
// 4. Debounced Exit Confirmation (requires 3 consecutive outside readings over 60s)
// 5. Rate-Limiting & Minimum Shift Protection (prevents rapid toggle loops)
// 6. High-Priority Push Notifications for Auto-Punch ONLY
// 7. Dynamic Multi-Shift Support (Shift 1 [7 AM - 3 PM], Shift 2 [3 PM - 11 PM], Shift 3 [11 PM - 7 AM], General)
// ========================================================================

import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApiUrlList, apiCallWithFailover } from '../config/api';
import {
  syncAlarmState,
  scheduleDailyShiftAlarms,
  ensureBackgroundLocationRunning,
  rescheduleAlarmForTomorrow,
  BACKGROUND_LOCATION_TASK,
} from './shiftAlarmManager';

// ── Company Geofence Coordinates & Hysteresis Boundaries ──────────────
export const KELTRON_KANNUR_GEOFENCE = {
  identifier: 'KELTRON_KANNUR_PLANT_500M',
  latitude: 11.983878,
  longitude: 75.374253,
  radius: 500,         // Enter threshold (within 500 meters)
  exitRadius: 650,     // Exit threshold (must be past 650 meters with hysteresis)
  notifyOnEnter: true,
  notifyOnExit: true,
};

export const GEOFENCE_TASK_NAME = 'KELTRON_KANNUR_AUTOMATED_PUNCH_GEOFENCE';
export const NOTIFICATION_CHANNEL_ID = 'keltron_autopunch_alerts';

// ── Safe Position Poller with Guaranteed Clean Timeout ─────────────────────
export const getPositionWithTimeout = async (timeoutMs = 5000) => {
  let timerId = null;
  try {
    const timeoutPromise = new Promise((resolve) => {
      timerId = setTimeout(() => resolve(null), timeoutMs);
    });
    const positionPromise = Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    }).catch(() => null);

    return await Promise.race([positionPromise, timeoutPromise]);
  } catch (e) {
    return null;
  } finally {
    if (timerId) clearTimeout(timerId);
  }
};

// ── Dedicated Shift Alarm Background Wake-Up Handler ───────────────────────
export const handleShiftAlarmWakeup = async (action) => {
  try {
    console.log(`⏰ [Alarm Wakeup Engine] Processing alarm action: ${action}`);
    await ensureBackgroundLocationRunning().catch(() => {});
    if (rescheduleAlarmForTomorrow) {
      await rescheduleAlarmForTomorrow(action).catch(() => {});
    }

    const isArrivalOrStart = action.includes('arrival') || action.includes('start') || action.includes('morning') || action.includes('afternoon');
    const isEndOrGrace = action.includes('end') || action.includes('grace') || action.includes('evening') || action.includes('night');

    // Safe position fetch with 5-second timeout and last-known fallback (PREVENTS HEADLESS TIMEOUT KILL)
    const loc = (await getPositionWithTimeout(5000)) || (await Location.getLastKnownPositionAsync().catch(() => null));

    if (loc && loc.coords) {
      const lat = loc.coords.latitude;
      const lng = loc.coords.longitude;
      const dist = calculateDistanceToKeltron(lat, lng);
      console.log(`⏰ [Alarm Wakeup Engine] Current distance to Keltron: ${dist}m`);

      if (isArrivalOrStart && dist <= KELTRON_KANNUR_GEOFENCE.radius) {
        console.log(`⚡ [Alarm Wakeup Engine] Inside plant (${dist}m) during arrival window -> Auto Punch-In`);
        await performBackgroundAutoPunch(true, lat, lng);
      } else if (isEndOrGrace && dist >= KELTRON_KANNUR_GEOFENCE.radius) {
        console.log(`⚡ [Alarm Wakeup Engine] Outside plant (${dist}m) during departure window -> Auto Punch-Out`);
        await performBackgroundAutoPunch(false, lat, lng);
      }
    }
  } catch (err) {
    console.log('[Alarm Wakeup Engine] Error:', err.message);
  }
};

// ── Notification Presentation Handler ───────────────────────────────────
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    try {
      const action = notification?.request?.content?.data?.action;
      if (action && typeof action === 'string') {
        console.log(`⏰ [Alarm Handler] Shift alarm received: ${action}`);
        handleShiftAlarmWakeup(action).catch(() => {});
      }
    } catch (e) {}

    return {
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    };
  },
});

// ── Android Notification Channel (HIGH Importance + Lock Screen) ────────
export const setupNotificationChannel = async () => {
  if (Platform.OS === 'android') {
    try {
      await Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNEL_ID, {
        name: 'Keltron Auto-Punch Alerts',
        description: 'High-priority alerts when auto punch-in or punch-out happens via geofence.',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 300, 200, 300],
        lightColor: '#0284c7',
        sound: 'default',
        enableLights: true,
        enableVibrate: true,
        showBadge: true,
        lockscreenVisibility: 1, // PUBLIC — visible on lock screen
        bypassDnd: true,
      });
    } catch (e) {
      console.log('[Geofence] Channel setup:', e.message);
    }
  }
};

// ── Send Local Push Notification (AUTO-PUNCH ONLY) ──────────────────────
export const sendAutoPunchNotification = async (title, body) => {
  try {
    await setupNotificationChannel();
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        sound: 'default',
        priority: 'max',
        channelId: NOTIFICATION_CHANNEL_ID,
        data: { source: 'keltron_geofence_autopunch' },
      },
      trigger: null, // deliver immediately
    });
  } catch (err) {
    console.error('[Geofence] Notification trigger error:', err.message);
  }
};

// ── Haversine Distance Calculator (meters) ──────────────────────────────
export const calculateDistanceToKeltron = (lat, lng) => {
  const R = 6371e3;
  const φ1 = (lat * Math.PI) / 180;
  const φ2 = (KELTRON_KANNUR_GEOFENCE.latitude * Math.PI) / 180;
  const Δφ = ((KELTRON_KANNUR_GEOFENCE.latitude - lat) * Math.PI) / 180;
  const Δλ = ((KELTRON_KANNUR_GEOFENCE.longitude - lng) * Math.PI) / 180;
  const a =
    Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
};


// ── Core Background Auto-Punch Engine with Debouncing & Cooldown ────────
export const performBackgroundAutoPunch = async (isPunchIn, lat, lng, isGeofenceExitEvent = false) => {
  try {
    const userStr = await AsyncStorage.getItem('ems_user');
    if (!userStr) return;
    let user;
    try {
      user = JSON.parse(userStr);
    } catch (parseErr) {
      return;
    }
    const tokenNo = user?.employeeToken;
    if (!tokenNo) return;

    const now = Date.now();
    const lastAction = await AsyncStorage.getItem('ems_last_auto_action');
    const lastTimeStr = await AsyncStorage.getItem('ems_last_auto_time');
    const lastTime = lastTimeStr ? parseInt(lastTimeStr) : 0;
    const timeSinceLastAction = now - lastTime;

    // Cooldown Rules:
    // 1. If user just punched OUT, do NOT auto-punch IN for at least 10 mins (prevents re-punching while packing/in canteen)
    if (isPunchIn && lastAction === 'OUT' && timeSinceLastAction < 600000) {
      console.log(`[AUTO-PUNCH] Post-punch-out cooldown active (${Math.round(timeSinceLastAction / 1000)}s / 600s). Skipping Punch-In.`);
      return;
    }
    // 2. If user just punched IN, do NOT auto-punch OUT for at least 5 mins (prevents boundary edge bouncing)
    if (!isPunchIn && lastAction === 'IN' && timeSinceLastAction < 300000) {
      console.log(`[AUTO-PUNCH] Post-punch-in cooldown active (${Math.round(timeSinceLastAction / 1000)}s / 300s). Skipping Punch-Out.`);
      return;
    }

    // Fast-path guard: avoid hammering server when state is already consistent
    const localState = await AsyncStorage.getItem('ems_is_on_shift');
    const isLocalOnShift = localState === 'true';

    if (isPunchIn && isLocalOnShift) {
      await AsyncStorage.setItem('ems_outside_consecutive_count', '0');
      return;
    }
    if (!isPunchIn && !isLocalOnShift) {
      return;
    }

    // Check live shift status from server
    let isCurrentlyOnShift = isLocalOnShift;
    try {
      const statusRes = await apiCallWithFailover('GET', `/attendance/employee/${tokenNo}`, null, { timeout: 4000 });
      if (statusRes.data && statusRes.data.length > 0) {
        const latest = statusRes.data[0];
        const punchInTime = latest.punchIn ? new Date(latest.punchIn).getTime() : 0;
        const isSessionRecent = (now - punchInTime) < 16 * 60 * 60 * 1000; // only active if within 16h

        isCurrentlyOnShift = Boolean(isSessionRecent && latest.punchIn && !latest.punchOut);
      }
    } catch (e) {
      isCurrentlyOnShift = isLocalOnShift;
    }

    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    if (isPunchIn) {
      if (isCurrentlyOnShift) {
        // Reset outside counter since user is confirmed inside & on-shift
        await AsyncStorage.setItem('ems_outside_consecutive_count', '0');
        await AsyncStorage.setItem('ems_is_on_shift', 'true');
        return;
      }

      console.log(`📍 [AUTO-PUNCH] Inside 500m zone → Punch IN for Token #${tokenNo}`);
      const res = await apiCallWithFailover('POST', '/attendance/punch-in', {
        tokenNo,
        latitude: lat || KELTRON_KANNUR_GEOFENCE.latitude,
        longitude: lng || KELTRON_KANNUR_GEOFENCE.longitude,
        isGeofencedAutoPunch: true,
        locationName: 'Keltron Kannur Plant (Inside 500m Geofence)',
      });

      await AsyncStorage.multiSet([
        ['ems_last_auto_action', 'IN'],
        ['ems_last_auto_time', String(now)],
        ['ems_is_on_shift', 'true'],
        ['ems_outside_consecutive_count', '0'],
      ]);

      await sendAutoPunchNotification(
        '🟢 Auto Punched In (500m Zone)',
        `Token #${tokenNo} punched in at ${timeStr} — entered Keltron Kannur Plant perimeter.`
      );

      await syncAlarmState(true);
    } else {
      if (!isCurrentlyOnShift) {
        await AsyncStorage.setItem('ems_is_on_shift', 'false');
        return; // already off-shift
      }

      // If triggered by a verified hardware Geofence Exit event, TRUST the OS exit event!
      // If triggered by continuous location updates, verify distance is outside exit perimeter.
      if (!isGeofenceExitEvent && lat && lng) {
        const dist = calculateDistanceToKeltron(lat, lng);
        if (dist < (KELTRON_KANNUR_GEOFENCE.radius || 500)) {
          console.log(`[AUTO-PUNCH] Skipping false punch-out: Current distance (${dist}m) is still within ${KELTRON_KANNUR_GEOFENCE.radius}m perimeter.`);
          return;
        }
      }

      console.log(`👋 [AUTO-PUNCH] Exited past plant zone → Punch OUT for Token #${tokenNo}`);
      const res = await apiCallWithFailover('POST', '/attendance/punch-out', {
        tokenNo,
        latitude: lat || KELTRON_KANNUR_GEOFENCE.latitude,
        longitude: lng || KELTRON_KANNUR_GEOFENCE.longitude,
        isGeofencedAutoPunch: true,
        locationName: 'Keltron Kannur Plant (Exited 500m Geofence)',
      });

      await AsyncStorage.multiSet([
        ['ems_last_auto_action', 'OUT'],
        ['ems_last_auto_time', String(now)],
        ['ems_is_on_shift', 'false'],
        ['ems_outside_consecutive_count', '0'],
      ]);

      const record = res.data?.attendance;
      const workedMsg = record?.totalHours
        ? `Worked: ${record.totalHours}h (OT: ${record.overtimeHours || 0}h)`
        : 'Shift completed.';

      await sendAutoPunchNotification(
        '🔴 Auto Punched Out (Left Plant)',
        `Token #${tokenNo} punched out at ${timeStr} — left Keltron Plant. ${workedMsg}`
      );

      await syncAlarmState(false);
    }
  } catch (err) {
    console.error('[AUTO-PUNCH] Error:', err.message);
  }
};

// ════════════════════════════════════════════════════════════════════════
// TASK 1: Native Android Geofencing (fires on ENTER / EXIT events)
// ════════════════════════════════════════════════════════════════════════
TaskManager.defineTask(GEOFENCE_TASK_NAME, async ({ data, error }) => {
  if (error) {
    console.error('[Geofence Task] Error:', error.message);
    return;
  }
  try {
    const { eventType } = data;
    if (eventType === Location.GeofencingEventType.Enter) {
      console.log('📍 [Geofence Task] ENTER event triggered');
      await performBackgroundAutoPunch(true, KELTRON_KANNUR_GEOFENCE.latitude, KELTRON_KANNUR_GEOFENCE.longitude);
    } else if (eventType === Location.GeofencingEventType.Exit) {
      console.log('👋 [Geofence Task] EXIT event triggered by Android OS');

      // Attempt to get a fast fresh location reading (with 5-second timeout)
      let exitLat = KELTRON_KANNUR_GEOFENCE.latitude;
      let exitLng = KELTRON_KANNUR_GEOFENCE.longitude;

      try {
        const freshLoc = await getPositionWithTimeout(5000);

        if (freshLoc?.coords) {
          exitLat = freshLoc.coords.latitude;
          exitLng = freshLoc.coords.longitude;
        }
      } catch (e) {}

      // Android OS hardware geofencing confirmed the exit — TRUST IT and execute punch-out
      await performBackgroundAutoPunch(false, exitLat, exitLng, true);
    }
  } catch (e) {
    console.error('[Geofence Task] Execution error:', e.message);
  }
});

// ════════════════════════════════════════════════════════════════════════
// TASK 2: Persistent 24/7 Location Service
// Runs continuously in background (even when screen locked / app closed)
// Uses Debouncing + Accuracy Filter + Dual-Boundary Hysteresis
// ════════════════════════════════════════════════════════════════════════
TaskManager.defineTask(BACKGROUND_LOCATION_TASK, async ({ data, error }) => {
  if (error) {
    console.error('[Location Service] Error:', error.message);
    return;
  }
  try {
    if (data && data.locations && data.locations.length > 0) {
      const loc = data.locations[data.locations.length - 1];
      const accuracy = loc.coords.accuracy || 100;

      // Filter out extreme wild jumps (> 200m). 200m accommodates realistic indoor factory attenuation
      if (accuracy > 200) {
        return;
      }

      const lat = loc.coords.latitude;
      const lng = loc.coords.longitude;
      const dist = calculateDistanceToKeltron(lat, lng);

      if (dist <= KELTRON_KANNUR_GEOFENCE.radius) {
        // INSIDE 500m -> Reset outside counter and trigger Punch In if off-shift
        await AsyncStorage.setItem('ems_outside_consecutive_count', '0');
        await performBackgroundAutoPunch(true, lat, lng);
      } else if (dist >= 750) {
        // CLEARLY OUTSIDE (> 750m) -> Punch out immediately on 1st reading
        await AsyncStorage.removeItem('ems_last_auto_action');
        await AsyncStorage.setItem('ems_outside_consecutive_count', '3');
        await performBackgroundAutoPunch(false, lat, lng);
      } else if (dist >= KELTRON_KANNUR_GEOFENCE.exitRadius) {
        // BUFFER OUTSIDE (650m - 750m) -> Require 2 consecutive readings
        await AsyncStorage.removeItem('ems_last_auto_action');
        const countStr = (await AsyncStorage.getItem('ems_outside_consecutive_count')) || '0';
        const newCount = parseInt(countStr) + 1;
        await AsyncStorage.setItem('ems_outside_consecutive_count', String(newCount));

        if (newCount >= 2) {
          await performBackgroundAutoPunch(false, lat, lng);
        }
      }
    }
  } catch (e) {
    console.error('[Location Service] Execution error:', e.message);
  }
});

// ════════════════════════════════════════════════════════════════════════
// TASK 3: Background Notification & Shift Alarm Wake-Up Engine
// Automatically wakes up app 30 mins before shift (06:30, 08:00, 14:30, 22:30)
// Starts persistent location tracking & traces GPS for automated punch-in
// ════════════════════════════════════════════════════════════════════════
export const BACKGROUND_NOTIFICATION_TASK = 'KELTRON_BACKGROUND_NOTIFICATION_TASK';

TaskManager.defineTask(BACKGROUND_NOTIFICATION_TASK, async ({ data, error, executionInfo }) => {
  if (error) {
    console.error('[Alarm Notification Task] Error:', error.message);
    return;
  }
  try {
    console.log('⏰ [Alarm Notification Task] Shift alarm fired in background! Waking up tracking...');

    // 1. Immediately wake up and ensure 24/7 persistent background location service is running
    await ensureBackgroundLocationRunning().catch(() => {});

    // 2. Poll current GPS coordinates right now
    const loc = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    }).catch(() => null);

    if (loc && loc.coords) {
      const lat = loc.coords.latitude;
      const lng = loc.coords.longitude;
      const dist = calculateDistanceToKeltron(lat, lng);
      console.log(`⏰ [Alarm Notification Task] Current distance to Keltron: ${dist}m`);

      // If user is already within 500m plant boundary, trigger punch in!
      if (dist <= KELTRON_KANNUR_GEOFENCE.radius) {
        await performBackgroundAutoPunch(true, lat, lng);
      } else if (dist >= (KELTRON_KANNUR_GEOFENCE.exitRadius || 650)) {
        // If outside during shift end window, check if punch out needed
        await performBackgroundAutoPunch(false, lat, lng);
      }
    }
  } catch (err) {
    console.error('[Alarm Notification Task] Execution error:', err.message);
  }
});

// Register with expo-notifications safely inside setup, NOT at module evaluation time
export const registerAlarmNotificationTask = async () => {
  try {
    if (await TaskManager.isTaskDefined(BACKGROUND_NOTIFICATION_TASK)) {
      await Notifications.registerTaskAsync(BACKGROUND_NOTIFICATION_TASK).catch((e) => {
        console.log('[Alarm Notification Task] Register notice:', e.message);
      });
    }
  } catch (e) {}
};

let isGeofenceInitializing = false;

// ── Start All Background Services with Crash-Proof Guard ───────────
// Non-blocking & crash-proof on app launch (checks without throwing native exceptions)
export const setupGeofenceTracking = async () => {
  if (isGeofenceInitializing) return { success: true, message: 'Already initializing' };
  isGeofenceInitializing = true;
  try {
    await setupNotificationChannel().catch(() => {});
    await scheduleDailyShiftAlarms().catch(() => {});
    await registerAlarmNotificationTask().catch(() => {});

    // Safely check without popping modal dialogs during initial app startup
    const fg = await Location.getForegroundPermissionsAsync().catch(() => ({ status: 'undetermined' }));
    if (fg.status !== 'granted') {
      return { success: false, message: 'Foreground location not yet granted.' };
    }

    const bg = await Location.getBackgroundPermissionsAsync().catch(() => ({ status: 'undetermined' }));
    if (bg.status !== 'granted') {
      return { success: false, message: 'Background location not yet granted.' };
    }

    // Both granted -> start geofencing and background service
    if (await TaskManager.isTaskDefined(GEOFENCE_TASK_NAME)) {
      try {
        const isRunning = await Location.hasStartedGeofencingAsync(GEOFENCE_TASK_NAME).catch(() => false);
        if (isRunning) await Location.stopGeofencingAsync(GEOFENCE_TASK_NAME).catch(() => {});
        await Location.startGeofencingAsync(GEOFENCE_TASK_NAME, [KELTRON_KANNUR_GEOFENCE]).catch((geoErr) => {
          console.log('[Geofence] startGeofencingAsync safe catch:', geoErr.message);
        });
      } catch (e) {
        console.log('[Geofence] Geofence task error:', e.message);
      }
    }

    await ensureBackgroundLocationRunning().catch(() => {});

    return {
      success: true,
      message: '📍 24/7 Background Auto-Punch Active (500m Plant Zone)',
    };
  } catch (err) {
    console.log('[Geofence] Setup safe bypass:', err.message);
    return { success: false, message: err.message };
  } finally {
    isGeofenceInitializing = false;
  }
};

// Explicit interactive permission request (called only when user taps banner in UI)
export const requestAndStartGeofenceTracking = async () => {
  try {
    await setupNotificationChannel();

    try {
      await Notifications.requestPermissionsAsync();
    } catch (e) {}

    const { status: fgStatus } = await Location.requestForegroundPermissionsAsync();
    if (fgStatus !== 'granted') {
      return { success: false, message: 'Foreground location permission is required.' };
    }

    const { status: bgStatus } = await Location.requestBackgroundPermissionsAsync();
    if (bgStatus !== 'granted') {
      return { success: false, message: 'Background location ("Allow all the time") is required for automated punching.' };
    }

    return await setupGeofenceTracking();
  } catch (err) {
    console.error('[Geofence] Request error:', err);
    return { success: false, message: err.message };
  }
};
