import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  ScrollView,
  RefreshControl,
  Image,
  Linking,
  Platform,
  Modal,
  AppState,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as IntentLauncher from 'expo-intent-launcher';
import { apiGet, apiPost, apiDelete } from '../config/api';
import { formatDate, formatTime } from '../utils/dateUtils';
import {
  KELTRON_KANNUR_GEOFENCE,
  calculateDistanceToKeltron,
  setupGeofenceTracking,
  requestAndStartGeofenceTracking,
  sendAutoPunchNotification,
} from '../utils/geofence';
import {
  SHIFT_PRESETS,
  getActiveShift,
  setActiveShift,
  detectShiftFromTime,
  evaluateShiftWindow,
  syncAlarmState,
  scheduleDailyShiftAlarms,
  ensureBackgroundLocationRunning,
} from '../utils/shiftAlarmManager';
import BackgroundPermissionModal from '../components/BackgroundPermissionModal';

// Memoized DigitalClock prevents full HomeScreen re-renders every second
const DigitalClock = React.memo(() => {
  const [timeStr, setTimeStr] = useState(() => new Date().toLocaleTimeString());
  useEffect(() => {
    const timer = setInterval(() => {
      setTimeStr(new Date().toLocaleTimeString());
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  return <Text style={styles.clockTime}>{timeStr}</Text>;
});

export default function HomeScreen({ user, onLogout, onNavigate }) {
  const [attendance, setAttendance] = useState(null);
  const [recentRecords, setRecentRecords] = useState([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [locationStatus, setLocationStatus] = useState('📍 Geofence Active (Keltron 500m Zone)');
  const [userLocation, setUserLocation] = useState(null);
  const [distanceMeters, setDistanceMeters] = useState(null);
  const [autoPunchEnabled, setAutoPunchEnabled] = useState(true);
  const [autoPunchMessage, setAutoPunchMessage] = useState('');
  const [hasBgPermission, setHasBgPermission] = useState(true);
  const [isPermModalVisible, setIsPermModalVisible] = useState(false);

  // Shift & Alarm Manager state
  const [activeShift, setActiveShiftState] = useState(SHIFT_PRESETS[0]);
  const [shiftEvaluation, setShiftEvaluation] = useState(null);

  const isPunchingInProgressRef = useRef(false);
  const lastPunchTypeRef = useRef(null);
  const lastPunchTimeRef = useRef(0);
  const lastResumeCheckRef = useRef(Date.now());

  const checkBgPermission = async () => {
    try {
      const fg = await Location.getForegroundPermissionsAsync().catch(() => ({ status: 'undetermined' }));
      const bg = await Location.getBackgroundPermissionsAsync().catch(() => ({ status: 'undetermined' }));
      const isGranted = bg.status === 'granted' && fg.status === 'granted';
      setHasBgPermission(isGranted);
      return isGranted;
    } catch (e) {
      return false;
    }
  };

  const requestBatteryOptimization = async () => {
    if (Platform.OS === 'android') {
      try {
        await IntentLauncher.startActivityAsync(
          IntentLauncher.ActivityAction.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
          { data: 'package:com.keltron.mpp.ems' }
        );
      } catch (e) {
        try {
          await IntentLauncher.startActivityAsync(
            IntentLauncher.ActivityAction.IGNORE_BATTERY_OPTIMIZATION_SETTINGS
          );
        } catch (err) {
          Linking.openSettings();
        }
      }
    } else {
      Linking.openSettings();
    }
  };

  const requestBgPerm = () => {
    setIsPermModalVisible(true);
  };

  // Automatic Shift Evaluation tick (Runs every 30s instead of 1s to maintain silky smooth 60 FPS)
  useEffect(() => {
    const updateShiftEval = () => {
      try {
        const now = new Date();
        const punchInTime = attendance?.punchIn ? new Date(attendance.punchIn).getTime() : 0;
        const isSessionRecent = (now.getTime() - punchInTime) < 16 * 60 * 60 * 1000;
        const isCurrentlyOnShift = Boolean(isSessionRecent && attendance?.punchIn && !attendance?.punchOut);

        // Auto-detect shift based on active punch or current time
        let detectedShift = SHIFT_PRESETS[0];
        if (isCurrentlyOnShift && attendance?.shiftStartTime) {
          if (attendance.shiftStartTime === '07:00') detectedShift = SHIFT_PRESETS[0];
          else if (attendance.shiftStartTime === '08:30') detectedShift = SHIFT_PRESETS[1];
          else if (attendance.shiftStartTime === '15:00') detectedShift = SHIFT_PRESETS[2];
          else if (attendance.shiftStartTime === '23:00') detectedShift = SHIFT_PRESETS[3];
          else if (typeof detectShiftFromTime === 'function') detectedShift = detectShiftFromTime(now);
        } else if (typeof detectShiftFromTime === 'function') {
          detectedShift = detectShiftFromTime(now);
        }

        setActiveShiftState((prev) => (prev?.id === detectedShift?.id ? prev : detectedShift));
        if (typeof evaluateShiftWindow === 'function') {
          setShiftEvaluation(evaluateShiftWindow(detectedShift, !!isCurrentlyOnShift, now));
        }
      } catch (err) {
        console.warn('Shift evaluation tick warning:', err.message);
      }
    };

    updateShiftEval();
    const timer = setInterval(updateShiftEval, 30000);
    return () => clearInterval(timer);
  }, [attendance]);

  // Update active shift when attendance updates
  useEffect(() => {
    const updateShift = async () => {
      try {
        const currentShift = await getActiveShift(new Date(), attendance).catch(() => SHIFT_PRESETS[0]);
        setActiveShiftState((prev) => (prev?.id === currentShift?.id ? prev : currentShift));
      } catch (e) {}
    };
    updateShift();
  }, [attendance]);

  // Initial geofence initialization & automatic install permission check (Mount only)
  useEffect(() => {
    const init = async () => {
      try {
        const isGranted = await checkBgPermission();
        if (!isGranted) {
          // Fresh install or missing permissions: automatically pop up permission onboarding modal
          setTimeout(() => {
            setIsPermModalVisible(true);
          }, 800);
        } else {
          // setupGeofenceTracking also coordinates daily alarms with internal guard
          await setupGeofenceTracking().catch(() => {});
        }
      } catch (e) {}
    };
    init();
  }, []);

  // Handle user tapping on shift reminder notifications (immediate GPS check & status refresh)
  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener(async (response) => {
      try {
        console.log('🔔 [HomeScreen] Notification tapped:', response?.notification?.request?.identifier);
        await fetchStatus();
        const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
        if (loc?.coords) {
          const lat = loc.coords.latitude;
          const lng = loc.coords.longitude;
          const dist = calculateDistanceToKeltron(lat, lng);
          if (dist <= KELTRON_KANNUR_GEOFENCE.radius) {
            const punchInTime = attendance?.punchIn ? new Date(attendance.punchIn).getTime() : 0;
            const isSessionRecent = (Date.now() - punchInTime) < 16 * 60 * 60 * 1000;
            const isPunchedIn = Boolean(isSessionRecent && attendance?.punchIn && !attendance?.punchOut);
            if (!isPunchedIn) {
              handleAutoPunchIn(lat, lng);
            }
          }
        }
      } catch (e) {
        console.log('Notification response handler error:', e.message);
      }
    });

    return () => {
      try {
        subscription.remove();
      } catch (e) {}
    };
  }, [attendance]);

  // Live Location Watcher with Hysteresis & Accuracy Filtering
  useEffect(() => {
    let subscriber = null;
    let isCancelled = false;
    let outsideCounter = 0;

    const startLocationWatch = async () => {
      try {
        const perm = await Location.getForegroundPermissionsAsync().catch(() => ({ status: 'undetermined' }));
        if (isCancelled) return;
        if (perm?.status !== 'granted') {
          setLocationStatus('📍 Location Permission Needed for Auto-Punch');
          return;
        }

        const sub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            timeInterval: 15000,
            distanceInterval: 20,
          },
          (loc) => {
            if (isCancelled) return;
            try {
              if (!loc || !loc.coords) return;
              const accuracy = loc.coords.accuracy || 100;
              // Ignore extreme wild GPS jumps (> 200m)
              if (accuracy > 200) return;

              const lat = loc.coords.latitude;
              const lng = loc.coords.longitude;
              setUserLocation((prev) => {
                if (prev && Math.abs(prev.latitude - lat) < 0.0001 && Math.abs(prev.longitude - lng) < 0.0001) {
                  return prev;
                }
                return { latitude: lat, longitude: lng };
              });

              const dist = calculateDistanceToKeltron(lat, lng);
              setDistanceMeters((prev) => (prev !== null && Math.abs(prev - dist) < 5 ? prev : dist));

              const isInside500m = dist <= KELTRON_KANNUR_GEOFENCE.radius;
              const isOutside650m = dist >= (KELTRON_KANNUR_GEOFENCE.exitRadius || 650);

              const nextStatus = isInside500m
                ? `📍 Inside 500m Plant Boundary (${dist}m)`
                : isOutside650m
                ? `📍 Outside Plant Perimeter (${dist}m)`
                : `📍 Buffer Zone (${dist}m from Plant)`;
              setLocationStatus((prev) => (prev === nextStatus ? prev : nextStatus));

              const now = Date.now();
              const timeSinceLastPunch = now - lastPunchTimeRef.current;

              // When user is confirmed outside, clear any post-punch-out cooldown
              if (isOutside650m && lastPunchTypeRef.current === 'OUT' && timeSinceLastPunch > 60000) {
                lastPunchTypeRef.current = null;
              }

              // Real-Time Automated Punch In / Out Trigger
              if (autoPunchEnabled && !isPunchingInProgressRef.current) {
                const punchInTime = attendance?.punchIn ? new Date(attendance.punchIn).getTime() : 0;
                const isSessionRecent = (now - punchInTime) < 16 * 60 * 60 * 1000;
                const isPunchedIn = Boolean(isSessionRecent && attendance?.punchIn && !attendance?.punchOut);

                const punchInCooldown = lastPunchTypeRef.current === 'OUT' && timeSinceLastPunch < 600000;
                if (isInside500m && !isPunchedIn && !punchInCooldown) {
                  isPunchingInProgressRef.current = true;
                  setAutoPunchMessage(`⚡ Auto-Punched In! Entered 500m perimeter (${dist}m)`);
                  handleAutoPunchIn(lat, lng).finally(() => {
                    isPunchingInProgressRef.current = false;
                  });
                } else if (isOutside650m && isPunchedIn) {
                  const punchOutCooldown = lastPunchTypeRef.current === 'IN' && timeSinceLastPunch < 300000;
                  if (!punchOutCooldown) {
                    outsideCounter += 1;
                    if (outsideCounter >= 3) {
                      isPunchingInProgressRef.current = true;
                      setAutoPunchMessage(`⚡ Auto-Punched Out! Left plant perimeter (${dist}m)`);
                      handleAutoPunchOut(lat, lng).finally(() => {
                        isPunchingInProgressRef.current = false;
                        outsideCounter = 0;
                      });
                    }
                  }
                }
              }
            } catch (watchErr) {
              console.log('Location watch callback handled error:', watchErr.message);
            }
          }
        ).catch(e => console.log('watchPositionAsync safe catch:', e.message));

        if (isCancelled) {
          sub?.remove();
        } else {
          subscriber = sub;
        }
      } catch (err) {
        console.log('Location watch start error:', err.message);
      }
    };

    startLocationWatch();

    return () => {
      isCancelled = true;
      try {
        if (subscriber) subscriber.remove();
      } catch (e) {}
    };
  }, [autoPunchEnabled, attendance]);

  const fetchStatus = async () => {
    if (!user?.employeeToken) return;
    try {
      const res = await apiGet(`/attendance/employee/${user.employeeToken}?limit=5`);
      if (res && res.data && res.data.length > 0) {
        setRecentRecords(res.data.slice(0, 5));
        const latest = res.data[0];
        setAttendance(latest);
        const nowTime = Date.now();
        const punchInTime = latest.punchIn ? new Date(latest.punchIn).getTime() : 0;
        const isSessionRecent = (nowTime - punchInTime) < 16 * 60 * 60 * 1000;
        const isCurrentlyOnShift = Boolean(isSessionRecent && latest?.punchIn && !latest?.punchOut);
        await syncAlarmState(!!isCurrentlyOnShift);
      } else {
        setAttendance(null);
        setRecentRecords([]);
        await syncAlarmState(false);
      }
    } catch (err) {
      console.error('Error fetching attendance status:', err);
    }
  };

  useEffect(() => {
    fetchStatus();
  }, []);

  // Self-healing AppState change listener: revive foreground service & refresh status when app returns from background
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState === 'active') {
        const now = Date.now();
        // Debounce resume checks so initial mount and rapid app switches don't race
        if (now - lastResumeCheckRef.current < 15000) return;
        lastResumeCheckRef.current = now;
        fetchStatus();
        ensureBackgroundLocationRunning().catch(() => {});
        scheduleDailyShiftAlarms().catch(() => {});
      }
    });
    return () => {
      try {
        subscription.remove();
      } catch (e) {}
    };
  }, [user?.employeeToken]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await fetchStatus();
    setRefreshing(false);
  };

  const handleAutoPunchIn = async (lat, lng) => {
    if (isPunchingInProgressRef.current) return;
    const now = Date.now();
    if (lastPunchTypeRef.current === 'IN' && (now - lastPunchTimeRef.current < 60000)) return;
    isPunchingInProgressRef.current = true;
    lastPunchTimeRef.current = now;
    lastPunchTypeRef.current = 'IN';

    try {
      const res = await apiPost('/attendance/punch-in', {
        tokenNo: user.employeeToken,
        latitude: lat || KELTRON_KANNUR_GEOFENCE.latitude,
        longitude: lng || KELTRON_KANNUR_GEOFENCE.longitude,
        isGeofencedAutoPunch: true,
        locationName: 'Keltron Kannur Plant (Inside 500m Geofence)'
      });
      if (res && res.data) {
        const timeStr = formatTime(new Date()) || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        await AsyncStorage.multiSet([
          ['ems_last_auto_action', 'IN'],
          ['ems_last_auto_time', String(Date.now())],
          ['ems_is_on_shift', 'true'],
        ]);
        await sendAutoPunchNotification(
          '🟢 Auto Punched In (500m Plant Zone)',
          `Token #${user.employeeToken} automatically punched in at ${timeStr} upon entering Keltron Kannur Plant.`
        );
        await syncAlarmState(true);
        await fetchStatus();
      }
    } catch (e) {
    } finally {
      isPunchingInProgressRef.current = false;
    }
  };

  const handleAutoPunchOut = async (lat, lng) => {
    if (isPunchingInProgressRef.current) return;
    const now = Date.now();
    if (lastPunchTypeRef.current === 'OUT' && (now - lastPunchTimeRef.current < 60000)) return;
    isPunchingInProgressRef.current = true;
    lastPunchTimeRef.current = now;
    lastPunchTypeRef.current = 'OUT';

    try {
      const res = await apiPost('/attendance/punch-out', {
        tokenNo: user.employeeToken,
        latitude: lat || KELTRON_KANNUR_GEOFENCE.latitude,
        longitude: lng || KELTRON_KANNUR_GEOFENCE.longitude,
        isGeofencedAutoPunch: true,
        locationName: 'Keltron Kannur Plant (Exited 500m Geofence)'
      });
      if (res && res.data) {
        const timeStr = formatTime(new Date()) || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        await AsyncStorage.multiSet([
          ['ems_last_auto_action', 'OUT'],
          ['ems_last_auto_time', String(Date.now())],
          ['ems_is_on_shift', 'false'],
        ]);
        await sendAutoPunchNotification(
          '🔴 Auto Punched Out (Left 500m Zone)',
          `Token #${user.employeeToken} automatically punched out at ${timeStr} upon leaving Keltron Kannur Plant.`
        );
        await syncAlarmState(false);
        await fetchStatus();
      }
    } catch (e) {
    } finally {
      isPunchingInProgressRef.current = false;
    }
  };

  const handlePunchIn = async () => {
    setLoading(true);
    const lat = userLocation?.latitude || KELTRON_KANNUR_GEOFENCE.latitude;
    const lng = userLocation?.longitude || KELTRON_KANNUR_GEOFENCE.longitude;
    const isInside = distanceMeters !== null ? distanceMeters <= KELTRON_KANNUR_GEOFENCE.radius : true;

    try {
      const res = await apiPost('/attendance/punch-in', {
        tokenNo: user.employeeToken,
        latitude: lat,
        longitude: lng,
        isGeofencedAutoPunch: isInside,
        locationName: isInside ? 'Keltron Kannur Plant (Inside 500m Geofence)' : `Mobile GPS (${distanceMeters || 0}m away)`
      });

      if (res) {
        lastPunchTypeRef.current = 'IN';
        lastPunchTimeRef.current = Date.now();
        await AsyncStorage.multiSet([
          ['ems_last_auto_action', 'IN'],
          ['ems_last_auto_time', String(Date.now())],
          ['ems_is_on_shift', 'true'],
        ]);
        Alert.alert('Punch In Success', res.data?.message || 'Punched in successfully');
        await syncAlarmState(true);
        await fetchStatus();
      } else {
        Alert.alert('Punch Failed', 'Unable to connect to server.');
      }
    } catch (err) {
      Alert.alert('Punch Failed', err.response?.data?.message || err.message);
    } finally {
      setLoading(false);
    }
  };

  const handlePunchOut = async () => {
    setLoading(true);
    const lat = userLocation?.latitude || KELTRON_KANNUR_GEOFENCE.latitude;
    const lng = userLocation?.longitude || KELTRON_KANNUR_GEOFENCE.longitude;
    const isInside = distanceMeters !== null ? distanceMeters <= KELTRON_KANNUR_GEOFENCE.radius : true;

    try {
      const res = await apiPost('/attendance/punch-out', {
        tokenNo: user.employeeToken,
        latitude: lat,
        longitude: lng,
        isGeofencedAutoPunch: isInside,
        locationName: isInside ? 'Keltron Kannur Plant (Inside 500m Geofence)' : `Mobile GPS (${distanceMeters || 0}m away)`
      });

      if (res) {
        lastPunchTypeRef.current = 'OUT';
        lastPunchTimeRef.current = Date.now();
        await AsyncStorage.multiSet([
          ['ems_last_auto_action', 'OUT'],
          ['ems_last_auto_time', String(Date.now())],
          ['ems_is_on_shift', 'false'],
        ]);
        Alert.alert('Punch Out Success', res.data?.message || 'Punched out successfully');
        await syncAlarmState(false);
        await fetchStatus();
      } else {
        Alert.alert('Punch Out Failed', 'Unable to connect to server.');
      }
    } catch (err) {
      Alert.alert('Punch Out Failed', err.response?.data?.message || err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteRecord = (id, dateStr) => {
    Alert.alert(
      'Delete Attendance Record',
      `Are you sure you want to delete the punch record for ${dateStr}?\n\nThis will remove the punch and recalculate your cycle hours.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const res = await apiDelete(`/attendance/${id}`);
              if (res) {
                lastPunchTypeRef.current = null;
                lastPunchTimeRef.current = 0;
                await AsyncStorage.multiRemove(['ems_last_auto_action', 'ems_last_auto_time']);
                Alert.alert('Deleted', 'Attendance record deleted successfully.');
                await fetchStatus();
              } else {
                Alert.alert('Error', 'Unable to delete attendance record.');
              }
            } catch (err) {
              Alert.alert('Error', err.message);
            }
          }
        }
      ]
    );
  };

  const handleCancelActivePunch = () => {
    if (!attendance || !attendance._id) return;
    const punchTimeStr = attendance.punchIn ? (formatTime(attendance.punchIn) || 'today') : 'today';
    Alert.alert(
      'Cancel / Delete Active Punch-In',
      `Did you punch in accidentally at ${punchTimeStr}?\n\nThis will delete your active punch-in and reset your shift status to OFF SHIFT.`,
      [
        { text: 'Keep Active', style: 'cancel' },
        {
          text: 'Delete Punch-In',
          style: 'destructive',
          onPress: async () => {
            try {
              setLoading(true);
              const res = await apiDelete(`/attendance/${attendance._id}`);
              if (res) {
                await syncAlarmState(false);
                await fetchStatus();
                Alert.alert('Punch-In Removed', 'Your accidental punch-in has been deleted and shift status reset.');
              } else {
                Alert.alert('Error', 'Unable to delete active punch.');
              }
            } catch (err) {
              Alert.alert('Error', err.message);
            } finally {
              setLoading(false);
            }
          }
        }
      ]
    );
  };

  const punchInTime = attendance?.punchIn ? new Date(attendance.punchIn).getTime() : 0;
  const isSessionRecent = (Date.now() - punchInTime) < 16 * 60 * 60 * 1000;
  const isPunchedIn = Boolean(attendance && attendance.punchIn && !attendance.punchOut && isSessionRecent);
  const isInside500m = distanceMeters !== null && distanceMeters <= KELTRON_KANNUR_GEOFENCE.radius;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor="#38bdf8" />}
    >
      {/* User Info Bar with MPP Official Logo Header */}
      <View style={styles.userCard}>
        <Image
          source={require('../../assets/icon.png')}
          style={styles.headerLogo}
          resizeMode="contain"
        />
        <View style={{ flex: 1, marginLeft: 10 }}>
          <Text style={styles.userName}>{user.employeeProfile?.name || `Token #${user.employeeToken}`}</Text>
          <Text style={styles.userRole}>
            Token #{user.employeeToken} • {user.role === 'SiteAdmin' ? 'ROOT ADMIN' : user.role}
          </Text>
        </View>
        <TouchableOpacity style={styles.logoutBtn} onPress={onLogout}>
          <Text style={styles.logoutText}>Logout</Text>
        </TouchableOpacity>
      </View>

      {/* Background Permission Notification Banner if needed */}
      {!hasBgPermission && (
        <TouchableOpacity style={styles.bgPermBanner} onPress={requestBgPerm}>
          <Text style={styles.bgPermTitle}>📍 Background Location Setup Needed</Text>
          <Text style={styles.bgPermText}>
            To punch in/out automatically without opening the app, tap here to enable "Allow all the time".
          </Text>
        </TouchableOpacity>
      )}

      {/* Smart Shift Alarm & Auto-Punch Scheduler Widget */}
      <View style={styles.alarmCard}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={{ fontSize: 16, marginRight: 6 }}>⏰</Text>
            <Text style={styles.alarmCardTitle}>AUTOMATIC SHIFT DETECTION</Text>
          </View>
          <View style={{
            backgroundColor: 'rgba(56, 189, 248, 0.15)',
            borderColor: '#38bdf8',
            borderWidth: 1,
            borderRadius: 6,
            paddingHorizontal: 8,
            paddingVertical: 3
          }}>
            <Text style={{ color: '#38bdf8', fontSize: 11, fontWeight: '700' }}>⚡ Auto-Identified</Text>
          </View>
        </View>

        <View style={styles.alarmShiftDetails}>
          <Text style={styles.alarmShiftTime}>
            Shift: <Text style={{ color: '#38bdf8', fontWeight: '800' }}>{activeShift?.name || 'Detecting...'}</Text>
          </Text>
          <Text style={styles.alarmWindowsText}>
            Schedule: {activeShift?.label} • Punch Window: {activeShift?.inWindowLabel}
          </Text>
        </View>

        {shiftEvaluation && (
          <View style={[styles.alarmStatusBadge, { borderColor: shiftEvaluation.color, backgroundColor: `${shiftEvaluation.color}18` }]}>
            <Text style={[styles.alarmBadgeText, { color: shiftEvaluation.color }]}>
              {shiftEvaluation.badge}
            </Text>
            <Text style={styles.alarmDescText}>
              {shiftEvaluation.description}
            </Text>
          </View>
        )}
      </View>

      {/* Digital Clock & 500m Automated Geofence Punch Widget */}
      <View style={styles.clockCard}>
        <Text style={styles.clockLabel}>MPP 500M AUTOMATED GEOFENCE PUNCHING</Text>
        <DigitalClock />
        <Text style={styles.dateLabel}>{new Date().toDateString()}</Text>

        {/* Live GPS Radar Bar (500m Radius) */}
        <View style={[styles.locationBar, isInside500m && styles.locationBarInside]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={[styles.locationText, isInside500m && { color: '#34d399' }]}>
              {locationStatus}
            </Text>
            <TouchableOpacity
              style={[styles.autoToggle, autoPunchEnabled && styles.autoToggleActive]}
              onPress={() => setAutoPunchEnabled(!autoPunchEnabled)}
            >
              <Text style={[styles.autoToggleText, autoPunchEnabled && { color: '#ffffff' }]}>
                {autoPunchEnabled ? '⚡ Auto: ON' : '⏸ Auto: OFF'}
              </Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.geofenceNote}>
            📍 Target: Keltron Kannur Plant (11.9838°N, 75.3742°E) • 500m Auto Zone
          </Text>

          {autoPunchMessage ? (
            <Text style={styles.autoMsgText}>{autoPunchMessage}</Text>
          ) : null}
        </View>

        <View style={styles.statusRow}>
          <Text style={styles.statusLabel}>Current Shift Status:</Text>
          <View style={isPunchedIn ? styles.badgeActive : styles.badgeInactive}>
            <Text style={isPunchedIn ? styles.badgeTextActive : styles.badgeTextInactive}>
              {isPunchedIn ? '🟢 ON SHIFT (PUNCHED IN)' : '⚪ OFF SHIFT'}
            </Text>
          </View>
        </View>

        {isPunchedIn ? (
          <View style={{ gap: 8 }}>
            <TouchableOpacity style={styles.punchOutBtn} onPress={handlePunchOut} disabled={loading}>
              {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.punchBtnText}>🔴 PUNCH OUT NOW</Text>}
            </TouchableOpacity>

            <TouchableOpacity style={styles.cancelPunchBtn} onPress={handleCancelActivePunch} disabled={loading}>
              <Text style={styles.cancelPunchBtnText}>🗑️ Cancel / Delete Unwanted Punch-In</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity style={styles.punchInBtn} onPress={handlePunchIn} disabled={loading}>
            {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.punchBtnText}>🟢 PUNCH IN NOW</Text>}
          </TouchableOpacity>
        )}

        <View style={styles.rulesNoteBox}>
          <Text style={styles.rulesNoteText}>
            ⏱ Working Hours = 7h 30m (30m lunch deducted) • OT after 8h 30m presence (30m grace) • Billing Cycle: 26th-25th
          </Text>
          <TouchableOpacity onPress={() => setIsPermModalVisible(true)} style={{ marginTop: 6, alignItems: 'center' }}>
            <Text style={{ fontSize: 10, color: '#38bdf8', fontWeight: '700' }}>
              ⚙️ Tap to Enable 24/7 Background Running ("Allow Background Power")
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Machine Log Book Feature Banner Tile */}
      <View style={{ marginHorizontal: 16, marginBottom: 12 }}>
        <TouchableOpacity
          style={{
            backgroundColor: '#1e293b',
            borderRadius: 12,
            borderWidth: 1.5,
            borderColor: '#0284c7',
            padding: 14,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.25,
            shadowRadius: 3.84,
            elevation: 4,
          }}
          onPress={() => onNavigate('machinelogs')}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 }}>
            <View style={{ width: 44, height: 44, borderRadius: 10, backgroundColor: 'rgba(2, 132, 199, 0.2)', alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 22 }}>📖</Text>
            </View>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ color: '#f8fafc', fontSize: 14, fontWeight: '800' }}>Machine Log Book</Text>
                <View style={{ backgroundColor: '#0284c7', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}>
                  <Text style={{ color: '#ffffff', fontSize: 9, fontWeight: '800' }}>DAILY PRODUCTION</Text>
                </View>
              </View>
              <Text style={{ color: '#94a3b8', fontSize: 11, marginTop: 2 }}>
                Record batch quantities, Form 1620135 & supervisor notes
              </Text>
            </View>
          </View>
          <Text style={{ color: '#38bdf8', fontSize: 18, fontWeight: '800', marginLeft: 8 }}>→</Text>
        </TouchableOpacity>
      </View>

      {/* Navigation Options Grid */}
      <View style={styles.navGrid}>
        <TouchableOpacity style={styles.navCard} onPress={() => onNavigate('history')}>
          <Text style={styles.navIcon}>📊</Text>
          <Text style={styles.navTitle}>Attendance & Cycle</Text>
          <Text style={styles.navSubtitle}>Monthly Shift Graph & Logs</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.navCard} onPress={() => onNavigate('notice')}>
          <Text style={styles.navIcon}>📋</Text>
          <Text style={styles.navTitle}>Shift Notice</Text>
          <Text style={styles.navSubtitle}>Unit 1 & 2 Roster Sheets</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.navGrid}>
        <TouchableOpacity style={styles.navCard} onPress={() => onNavigate('payroll')}>
          <Text style={styles.navIcon}>💰</Text>
          <Text style={styles.navTitle}>Payroll (26th-25th)</Text>
          <Text style={styles.navSubtitle}>View Salary & OT Payslip</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.navCard} onPress={() => onNavigate('maintenance')}>
          <Text style={styles.navIcon}>🔧</Text>
          <Text style={styles.navTitle}>Cleaning Alerts</Text>
          <Text style={styles.navSubtitle}>Machine Status & Alerts</Text>
        </TouchableOpacity>
      </View>

      {/* Recent Attendance & Overtime Logs */}
      <View style={styles.historyCard}>
        <Text style={styles.historyTitle}>Recent Attendance & Overtime Logs</Text>
        {recentRecords.length > 0 ? (
          recentRecords.map((rec) => {
            const dateStr = formatDate(rec.date, {
              day: '2-digit',
              month: 'short'
            });
            const inTime = formatTime(rec.punchIn) || '-';
            const outTime = rec.punchOut ? formatTime(rec.punchOut) : 'On Shift';

            return (
              <View key={rec._id} style={styles.logItem}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.logDate}>{dateStr}</Text>
                  <Text style={styles.logSub}>
                    In: {inTime} • Out: {outTime}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end', justifyContent: 'center' }}>
                  <Text style={styles.logHours}>
                    {rec.totalHours ? `${rec.totalHours} hrs` : 'In Progress'}
                  </Text>
                  <Text style={[styles.logOt, rec.overtimeHours > 0 && { color: '#fbbf24' }]}>
                    OT: {rec.overtimeHours > 0 ? `+${rec.overtimeHours} hrs` : '0 hrs'}
                  </Text>
                  <TouchableOpacity
                    style={styles.deleteMiniBtn}
                    onPress={() => handleDeleteRecord(rec._id, dateStr)}
                  >
                    <Text style={styles.deleteMiniBtnText}>🗑️ Delete</Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })
        ) : (
          <Text style={styles.emptyNote}>No attendance punch logs recorded yet.</Text>
        )}
      </View>

      {/* 24/7 Background Attendance & Power Permissions Onboarding Modal */}
      <BackgroundPermissionModal
        visible={isPermModalVisible}
        onClose={() => setIsPermModalVisible(false)}
        onPermissionsGranted={() => {
          setHasBgPermission(true);
          checkBgPermission();
        }}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0f172a',
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  userCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#334155',
  },
  headerLogo: {
    width: 44,
    height: 44,
    borderRadius: 8,
  },
  userName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#f8fafc',
  },
  userRole: {
    fontSize: 12,
    color: '#06b6d4',
    fontWeight: '600',
    marginTop: 2,
  },
  logoutBtn: {
    backgroundColor: '#334155',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
  },
  logoutText: {
    color: '#f8fafc',
    fontSize: 12,
    fontWeight: '600',
  },
  bgPermBanner: {
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    borderColor: '#f59e0b',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
  },
  bgPermTitle: {
    color: '#fbbf24',
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 3,
  },
  bgPermText: {
    color: '#fde68a',
    fontSize: 11,
    lineHeight: 15,
  },
  alarmCard: {
    backgroundColor: '#1e293b',
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#334155',
  },
  alarmCardTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#38bdf8',
    letterSpacing: 0.5,
  },
  shiftChangeBtn: {
    backgroundColor: '#0f172a',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#0284c7',
  },
  shiftChangeText: {
    color: '#38bdf8',
    fontSize: 11,
    fontWeight: '700',
  },
  alarmShiftDetails: {
    marginTop: 8,
    marginBottom: 8,
  },
  alarmShiftTime: {
    fontSize: 13,
    color: '#f8fafc',
    fontWeight: '600',
  },
  alarmWindowsText: {
    fontSize: 11,
    color: '#94a3b8',
    marginTop: 2,
  },
  alarmStatusBadge: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    marginTop: 4,
  },
  alarmBadgeText: {
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 3,
  },
  alarmDescText: {
    fontSize: 10.5,
    color: '#cbd5e1',
    lineHeight: 14,
  },
  clockCard: {
    backgroundColor: '#1e293b',
    borderRadius: 16,
    padding: 18,
    alignItems: 'center',
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#334155',
  },
  clockLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#94a3b8',
    letterSpacing: 0.5,
  },
  clockTime: {
    fontSize: 32,
    fontWeight: '800',
    color: '#38bdf8',
    marginVertical: 4,
  },
  dateLabel: {
    fontSize: 12,
    color: '#94a3b8',
    marginBottom: 8,
  },
  locationBar: {
    width: '100%',
    backgroundColor: '#0f172a',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#0284c7',
    marginBottom: 12,
  },
  locationBarInside: {
    borderColor: '#10b981',
  },
  locationText: {
    fontSize: 11,
    color: '#38bdf8',
    fontWeight: '700',
    flex: 1,
  },
  autoToggle: {
    backgroundColor: 'rgba(244, 63, 94, 0.2)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#f43f5e',
  },
  autoToggleActive: {
    backgroundColor: '#10b981',
    borderColor: '#10b981',
  },
  autoToggleText: {
    color: '#f87171',
    fontSize: 10,
    fontWeight: '700',
  },
  geofenceNote: {
    fontSize: 9,
    color: '#94a3b8',
    marginTop: 4,
  },
  autoMsgText: {
    fontSize: 10,
    color: '#fbbf24',
    fontWeight: '700',
    marginTop: 4,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  statusLabel: {
    fontSize: 13,
    color: '#cbd5e1',
    marginRight: 8,
  },
  badgeActive: {
    backgroundColor: 'rgba(16, 185, 129, 0.2)',
    borderColor: '#10b981',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  badgeTextActive: {
    color: '#34d399',
    fontSize: 12,
    fontWeight: '700',
  },
  badgeInactive: {
    backgroundColor: 'rgba(148, 163, 184, 0.2)',
    borderColor: '#64748b',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  badgeTextInactive: {
    color: '#cbd5e1',
    fontSize: 12,
    fontWeight: '700',
  },
  punchInBtn: {
    backgroundColor: '#10b981',
    width: '100%',
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  punchOutBtn: {
    backgroundColor: '#f43f5e',
    width: '100%',
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  punchBtnText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '800',
  },
  rulesNoteBox: {
    marginTop: 10,
    backgroundColor: '#090d16',
    borderRadius: 6,
    padding: 8,
    width: '100%',
  },
  rulesNoteText: {
    fontSize: 9.5,
    color: '#94a3b8',
    textAlign: 'center',
    lineHeight: 14,
  },
  navGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  navCard: {
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 14,
    width: '48%',
    borderWidth: 1,
    borderColor: '#334155',
  },
  navIcon: {
    fontSize: 24,
    marginBottom: 6,
  },
  navTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#f8fafc',
  },
  navSubtitle: {
    fontSize: 11,
    color: '#94a3b8',
    marginTop: 2,
  },
  historyCard: {
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: '#334155',
  },
  historyTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#f8fafc',
    marginBottom: 10,
  },
  logItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  logDate: {
    fontSize: 13,
    fontWeight: '700',
    color: '#f8fafc',
  },
  logSub: {
    fontSize: 11,
    color: '#94a3b8',
    marginTop: 2,
  },
  logHours: {
    fontSize: 13,
    fontWeight: '700',
    color: '#34d399',
  },
  logOt: {
    fontSize: 11,
    color: '#94a3b8',
    fontWeight: '600',
    marginTop: 2,
  },
  emptyNote: {
    color: '#94a3b8',
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 10,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContent: {
    backgroundColor: '#1e293b',
    borderRadius: 16,
    padding: 20,
    width: '100%',
    borderWidth: 1,
    borderColor: '#334155',
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#f8fafc',
    marginBottom: 4,
  },
  modalSub: {
    fontSize: 12,
    color: '#94a3b8',
    marginBottom: 16,
    lineHeight: 16,
  },
  shiftOptionCard: {
    backgroundColor: '#0f172a',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#334155',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  shiftOptionCardActive: {
    borderColor: '#0284c7',
    backgroundColor: '#0c1b33',
  },
  shiftOptionName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#f8fafc',
  },
  shiftOptionTime: {
    fontSize: 12,
    color: '#cbd5e1',
    marginTop: 2,
  },
  shiftOptionWindow: {
    fontSize: 10,
    color: '#94a3b8',
    marginTop: 2,
  },
  modalCloseBtn: {
    marginTop: 8,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: '#334155',
    borderRadius: 8,
  },
  modalCloseText: {
    color: '#f8fafc',
    fontSize: 13,
    fontWeight: '700',
  },
  cancelPunchBtn: {
    backgroundColor: 'rgba(244, 63, 94, 0.15)',
    borderWidth: 1,
    borderColor: '#f43f5e',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelPunchBtnText: {
    color: '#f87171',
    fontSize: 12,
    fontWeight: '700',
  },
  deleteMiniBtn: {
    backgroundColor: 'rgba(244, 63, 94, 0.15)',
    borderWidth: 1,
    borderColor: '#f43f5e',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 4,
    marginTop: 4,
  },
  deleteMiniBtnText: {
    color: '#f87171',
    fontSize: 10,
    fontWeight: '700',
  },
});
