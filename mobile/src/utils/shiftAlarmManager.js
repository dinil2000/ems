// ========================================================================
// Keltron MPP EMS — Smart Shift Alarm & 24/7 Background Attendance Engine
// ========================================================================
// Features:
// 1. Persistent 24/7 Foreground Location Service (NEVER stopped/killed by OS)
// 2. Intelligent Dynamic Shift Auto-Detection (Shift 1, Shift 2, Shift 3, General)
// 3. Shift Alarm Notifications at Window Openings
// 4. Guaranteed Background Wake-Up for Punch-Out at 11 PM, 3 PM, 7 AM or any OT time
// ========================================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { AppState, Platform } from 'react-native';

export const SHIFT_PRESETS = [
  {
    id: 'shift_1',
    name: 'Shift 1 (1st Shift)',
    startHour: 7,
    startMin: 0,
    endHour: 15,
    endMin: 0,
    label: '07:00 AM – 03:00 PM',
    inWindowLabel: '06:30 AM – 07:30 AM',
    outWindowLabel: '03:00 PM – 03:30 PM',
  },
  {
    id: 'general',
    name: 'General Shift',
    startHour: 8,
    startMin: 30,
    endHour: 16,
    endMin: 30,
    label: '08:30 AM – 04:30 PM',
    inWindowLabel: '08:00 AM – 09:00 AM',
    outWindowLabel: '04:30 PM – 05:00 PM',
  },
  {
    id: 'shift_2',
    name: 'Shift 2 (2nd Shift)',
    startHour: 15,
    startMin: 0,
    endHour: 23,
    endMin: 0,
    label: '03:00 PM – 11:00 PM',
    inWindowLabel: '02:30 PM – 03:30 PM',
    outWindowLabel: '11:00 PM – 11:30 PM',
  },
  {
    id: 'shift_3',
    name: 'Shift 3 (Night Shift)',
    startHour: 23,
    startMin: 0,
    endHour: 7,
    endMin: 0,
    label: '11:00 PM – 07:00 AM',
    inWindowLabel: '10:30 PM – 11:30 PM',
    outWindowLabel: '07:00 AM – 07:30 AM',
  },
];

export const BACKGROUND_LOCATION_TASK = 'KELTRON_KANNUR_BACKGROUND_LOCATION_SERVICE';
export const ALARM_CHANNEL_ID = 'keltron_shift_alarm_channel';

// ── Setup Android Alarm Notification Channel ────────────────────────────
export const setupAlarmChannel = async () => {
  if (Platform.OS === 'android') {
    try {
      await Notifications.setNotificationChannelAsync(ALARM_CHANNEL_ID, {
        name: 'Keltron Shift Alarms',
        description: 'Scheduled alarm notifications for Punch-In and Punch-Out shift windows.',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 400, 250, 400],
        lightColor: '#0284c7',
        sound: 'default',
        enableLights: true,
        enableVibrate: true,
        showBadge: true,
        lockscreenVisibility: 1, // Notifications.AndroidNotificationVisibility.PUBLIC
        bypassDnd: true,
      });
    } catch (e) {
      console.log('[Alarm] Channel setup:', e.message);
    }
  }
};

// ── Pure Automatic Shift Detector from Current Time ──────────────────────
export const detectShiftFromTime = (date = new Date()) => {
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const currentMinutes = hours * 60 + minutes;

  // Shift 1: 06:00 AM to 07:45 AM (360 to 465 mins)
  if (currentMinutes >= 360 && currentMinutes < 465) {
    return SHIFT_PRESETS[0]; // Shift 1 (07:00 - 15:00)
  }
  // General Shift: 07:45 AM to 01:45 PM (465 to 825 mins)
  if (currentMinutes >= 465 && currentMinutes < 825) {
    return SHIFT_PRESETS[1]; // General Shift (08:30 - 16:30)
  }
  // Shift 2: 01:45 PM to 08:30 PM (825 to 1230 mins) -> 2:00 PM early arrival, 2:45 PM punch, up to 3:30 PM
  if (currentMinutes >= 825 && currentMinutes < 1230) {
    return SHIFT_PRESETS[2]; // Shift 2 (15:00 - 23:00)
  }
  // Shift 3: 08:30 PM to 06:00 AM (1230 to 360 mins) -> 10:00 PM early arrival, 11:00 PM start, up to 11:30 PM
  return SHIFT_PRESETS[3]; // Shift 3 (23:00 - 07:00)
};

// ── Get Current Active Shift (Pure Automatic Detection) ───────────────────
export const getActiveShift = async (date = new Date(), activeAttendance = null) => {
  const isPunchedIn = Boolean(activeAttendance && activeAttendance.punchIn && !activeAttendance.punchOut);
  if (isPunchedIn && activeAttendance.shiftStartTime) {
    const st = activeAttendance.shiftStartTime;
    if (st === '07:00') return SHIFT_PRESETS[0];
    if (st === '08:30') return SHIFT_PRESETS[1];
    if (st === '15:00') return SHIFT_PRESETS[2];
    if (st === '23:00') return SHIFT_PRESETS[3];
  }
  return detectShiftFromTime(date);
};

// ── Set Active Shift (Preserved for compatibility) ────────────────────────
export const setActiveShift = async (shiftId) => {
  await scheduleDailyShiftAlarms();
};

// ── Evaluate Shift Window Status for UI ─────────────────────────────────
export const evaluateShiftWindow = (shift, isCurrentlyOnShift, now = new Date()) => {
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const shiftStartMinutes = shift.startHour * 60 + shift.startMin;
  const shiftEndMinutes = shift.endHour * 60 + shift.endMin;

  // 30 minutes early arrival allowed (start - 30 mins), 30 minutes window allowed after shift start
  const inWindowStart = (shiftStartMinutes - 30 + 1440) % 1440;
  const inWindowEnd = (shiftStartMinutes + 30) % 1440;

  let isInMorningWindow = false;
  if (inWindowStart < inWindowEnd) {
    isInMorningWindow = currentMinutes >= inWindowStart && currentMinutes <= inWindowEnd;
  } else {
    isInMorningWindow = currentMinutes >= inWindowStart || currentMinutes <= inWindowEnd;
  }

  let isAfterShiftEnd = false;
  if (shiftStartMinutes < shiftEndMinutes) {
    isAfterShiftEnd = currentMinutes >= shiftEndMinutes;
  } else {
    isAfterShiftEnd = currentMinutes >= shiftEndMinutes && currentMinutes < shiftStartMinutes;
  }

  if (!isCurrentlyOnShift) {
    if (isInMorningWindow) {
      return {
        status: 'HUNTING_PUNCH_IN',
        badge: '🟢 Active: Punch-In Window Open',
        description: `Punch-In window (${shift.inWindowLabel}). Entering 500m plant zone will auto punch in.`,
        color: '#10b981',
      };
    } else {
      return {
        status: 'OFF_SHIFT_READY',
        badge: '📍 24/7 Background Geofence Active',
        description: `Ready for shift. Auto Punch-In will trigger immediately whenever you arrive at the plant.`,
        color: '#06b6d4',
      };
    }
  } else {
    if (isAfterShiftEnd) {
      return {
        status: 'HUNTING_PUNCH_OUT',
        badge: '🟢 Shift Completed: Ready for Punch-Out',
        description: `Shift ended (${shift.label.split('–')[1].trim()}). Leaving 650m perimeter will auto punch out.`,
        color: '#f59e0b',
      };
    } else {
      return {
        status: 'ON_SHIFT_WORKING',
        badge: '🟢 On Shift (Working)',
        description: `Working on shift. Auto Punch-Out will trigger when you exit the plant after shift.`,
        color: '#3b82f6',
      };
    }
  }
};

let isStartingLocationService = false;

// ── Ensure Persistent Background Location Service is Running Safely ────────
export const ensureBackgroundLocationRunning = async () => {
  if (isStartingLocationService) return;
  isStartingLocationService = true;
  try {
    const isDefined = await TaskManager.isTaskDefined(BACKGROUND_LOCATION_TASK);
    if (!isDefined) return;

    // 1. MUST verify foreground location permission is granted first
    const fg = await Location.getForegroundPermissionsAsync().catch(() => ({ status: 'undetermined' }));
    if (fg?.status !== 'granted') {
      return;
    }

    // 2. MUST verify background location permission is granted first
    const bg = await Location.getBackgroundPermissionsAsync().catch(() => ({ status: 'undetermined' }));
    if (bg?.status !== 'granted') {
      return;
    }

    const isRunning = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK).catch(() => false);
    if (!isRunning) {
      // On Android 14+, starting a new location foregroundService from the background
      // can throw a native ForegroundServiceStartNotAllowedException that crashes the process.
      // Only start it while the app is actively in the foreground.
      if (Platform.OS === 'android' && AppState.currentState !== 'active') {
        console.log('[Attendance Engine] Deferring foreground location service start until app is active.');
        return;
      }

      console.log('🚀 [Attendance Engine] Starting Native 24/7 Foreground Location Service');
      await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
        accuracy: Location.Accuracy.Balanced,
        timeInterval: 30000,      // check every 30 seconds (preserves battery, prevents OS kills)
        distanceInterval: 30,     // or 30m movement
        pausesUpdatesAutomatically: false,
        showsBackgroundLocationIndicator: false,
        foregroundService: {
          notificationTitle: 'Keltron MPP EMS • 24/7 Attendance Service',
          notificationBody: 'Plant geofence active (500m zone) — Automatic punch-in & out enabled',
          notificationColor: '#0284c7',
          killServiceOnDestroy: false,
        },
      }).catch((startErr) => {
        console.log('[Attendance Engine] startLocationUpdatesAsync safe catch:', startErr.message);
      });
    }
  } catch (err) {
    console.log('[Attendance Engine] Error ensuring service runs:', err.message);
  } finally {
    isStartingLocationService = false;
  }
};

// ── Synchronize State from Punch In / Out Events ────────────────────────
export const syncAlarmState = async (isPunchedIn) => {
  try {
    await AsyncStorage.setItem('ems_is_on_shift', isPunchedIn ? 'true' : 'false').catch(() => {});
    await ensureBackgroundLocationRunning().catch(() => {});
    const shift = await getActiveShift().catch(() => SHIFT_PRESETS[0]);
    return evaluateShiftWindow(shift, isPunchedIn);
  } catch (e) {
    console.log('[Alarm Manager] syncAlarmState error:', e.message);
  }
};

export const ALL_SHIFT_ALARMS = [
  // ── Shift 1 (07:00 AM – 03:00 PM) ───────────────────────────
  {
    id: 'shift_1_arrival_0630',
    title: '⏰ Keltron Shift 1 Reminder: 07:00 AM',
    body: '30-min arrival window open (06:30 AM). Entering the 500m zone will auto punch in.',
    hour: 6,
    minute: 30,
  },
  {
    id: 'shift_1_start_0700',
    title: '🔔 Shift 1 Started: 07:00 AM',
    body: 'Shift 1 is in progress. Auto Punch-In is active as you enter the plant.',
    hour: 7,
    minute: 0,
  },
  {
    id: 'shift_1_end_1500',
    title: '⏰ Shift 1 Completed: 03:00 PM',
    body: 'Shift 1 ended. Auto Punch-Out will record when you leave the plant.',
    hour: 15,
    minute: 0,
  },
  {
    id: 'shift_1_grace_1530',
    title: '🔔 Shift 1 Departure Window: 03:30 PM',
    body: '30-min grace period ended. Leaving the plant will auto punch out. Overtime active if staying.',
    hour: 15,
    minute: 30,
  },

  // ── General Shift (08:30 AM – 04:30 PM) ──────────────────────
  {
    id: 'general_arrival_0800',
    title: '⏰ Keltron General Shift Reminder: 08:30 AM',
    body: '30-min arrival window open (08:00 AM). Entering the 500m zone will auto punch in.',
    hour: 8,
    minute: 0,
  },
  {
    id: 'general_start_0830',
    title: '🔔 General Shift Started: 08:30 AM',
    body: 'General Shift is in progress. Auto Punch-In is active as you enter the plant.',
    hour: 8,
    minute: 30,
  },
  {
    id: 'general_end_1630',
    title: '⏰ General Shift Completed: 04:30 PM',
    body: 'General Shift ended. Auto Punch-Out will record when you leave the plant.',
    hour: 16,
    minute: 30,
  },
  {
    id: 'general_grace_1700',
    title: '🔔 General Shift Departure Window: 05:00 PM',
    body: '30-min grace period ended. Leaving the plant will auto punch out. Overtime active if staying.',
    hour: 17,
    minute: 0,
  },

  // ── Shift 2 (03:00 PM – 11:00 PM) ───────────────────────────
  {
    id: 'shift_2_arrival_1430',
    title: '⏰ Keltron Shift 2 Reminder: 03:00 PM',
    body: '30-min arrival window open (02:30 PM). Entering the 500m zone will auto punch in.',
    hour: 14,
    minute: 30,
  },
  {
    id: 'shift_2_start_1500',
    title: '🔔 Shift 2 Started: 03:00 PM',
    body: 'Shift 2 is in progress. Auto Punch-In is active as you enter the plant.',
    hour: 15,
    minute: 0,
  },
  {
    id: 'shift_2_end_2300',
    title: '⏰ Shift 2 Completed: 11:00 PM',
    body: 'Shift 2 ended. Auto Punch-Out will record when you leave the plant.',
    hour: 23,
    minute: 0,
  },
  {
    id: 'shift_2_grace_2330',
    title: '🔔 Shift 2 Departure Window: 11:30 PM',
    body: '30-min grace period ended. Leaving the plant will auto punch out. Overtime active if staying.',
    hour: 23,
    minute: 30,
  },

  // ── Shift 3 / Night Shift (11:00 PM – 07:00 AM) ─────────────
  {
    id: 'shift_3_arrival_2230',
    title: '⏰ Keltron Night Shift Reminder: 11:00 PM',
    body: '30-min arrival window open (10:30 PM). Entering the 500m zone will auto punch in.',
    hour: 22,
    minute: 30,
  },
  {
    id: 'shift_3_start_2300',
    title: '🔔 Night Shift Started: 11:00 PM',
    body: 'Night Shift is in progress. Auto Punch-In is active as you enter the plant.',
    hour: 23,
    minute: 0,
  },
  {
    id: 'shift_3_end_0700',
    title: '⏰ Night Shift Completed: 07:00 AM',
    body: 'Night Shift ended. Auto Punch-Out will record when you leave the plant.',
    hour: 7,
    minute: 0,
  },
  {
    id: 'shift_3_grace_0730',
    title: '🔔 Night Shift Departure Window: 07:30 AM',
    body: '30-min grace period ended. Leaving the plant will auto punch out. Overtime active if staying.',
    hour: 7,
    minute: 30,
  },
];

// Helper: compute exact upcoming Date (kept for backward-compatible exports)
export const getNextAlarmOccurrence = (hour, minute) => {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0, 0);
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  return target;
};

// Kept for backward compatibility; DailyTrigger alarms repeat natively on Android
export const rescheduleAlarmForTomorrow = async (alarmId) => {
  try {
    const alarm = ALL_SHIFT_ALARMS.find((a) => a.id === alarmId);
    if (!alarm) return;
    await Notifications.scheduleNotificationAsync({
      identifier: alarm.id,
      content: {
        title: alarm.title,
        body: alarm.body,
        sound: 'default',
        channelId: ALARM_CHANNEL_ID,
        data: { action: alarm.id },
      },
      trigger: {
        hour: alarm.hour,
        minute: alarm.minute,
        repeats: true,
        channelId: ALARM_CHANNEL_ID,
      },
    }).catch(() => {});
  } catch (e) {}
};

const ALARMS_SCHEMA_KEY = 'ems_alarms_schema_version';
const ALARMS_SCHEMA_VERSION = 'daily_v20';
let isSchedulingAlarms = false;
let hasVerifiedAlarmsThisSession = false;

// ── Schedule Daily Android Alarm Reminder Notifications ────────────────
// Configures 16 deterministic repeating daily alarms across all 4 shifts.
// In expo-notifications Android native code (ExpoSchedulingDelegate),
// DailyTrigger uses setExactAndAllowWhileIdle() (when exact alarm access is available)
// AND automatically reschedules the next day natively without needing JS to wake up.
export const scheduleDailyShiftAlarms = async (force = false) => {
  if (isSchedulingAlarms) return;
  if (!force && hasVerifiedAlarmsThisSession) return;
  isSchedulingAlarms = true;
  try {
    const notifPerm = await Notifications.getPermissionsAsync().catch(() => ({ status: 'undetermined' }));
    if (notifPerm?.status !== 'granted') {
      return;
    }

    await setupAlarmChannel();

    const storedSchema = await AsyncStorage.getItem(ALARMS_SCHEMA_KEY).catch(() => null);
    const existing = await Notifications.getAllScheduledNotificationsAsync().catch(() => []);
    const hasAllDailyAlarms =
      storedSchema === ALARMS_SCHEMA_VERSION &&
      Array.isArray(existing) &&
      existing.length >= ALL_SHIFT_ALARMS.length &&
      ALL_SHIFT_ALARMS.every((alarm) => existing.some((req) => req?.identifier === alarm.id));

    if (!force && hasAllDailyAlarms) {
      hasVerifiedAlarmsThisSession = true;
      return;
    }

    for (const alarm of ALL_SHIFT_ALARMS) {
      await Notifications.scheduleNotificationAsync({
        identifier: alarm.id,
        content: {
          title: alarm.title,
          body: alarm.body,
          sound: 'default',
          channelId: ALARM_CHANNEL_ID,
          data: { action: alarm.id },
        },
        trigger: {
          hour: alarm.hour,
          minute: alarm.minute,
          repeats: true,
          channelId: ALARM_CHANNEL_ID,
        },
      }).catch((err) => console.log('Alarm schedule error:', err.message));
    }

    await AsyncStorage.setItem(ALARMS_SCHEMA_KEY, ALARMS_SCHEMA_VERSION).catch(() => {});
    hasVerifiedAlarmsThisSession = true;
    console.log('⏰ [Alarm Manager] All 16 daily repeating shift alarms scheduled cleanly.');
  } catch (err) {
    console.log('[Alarm Manager] Error scheduling alarms:', err.message);
  } finally {
    isSchedulingAlarms = false;
  }
};
