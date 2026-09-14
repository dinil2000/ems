import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Alert,
  Platform,
  Linking,
} from 'react-native';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as IntentLauncher from 'expo-intent-launcher';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setupGeofenceTracking } from '../utils/geofence';
import { scheduleDailyShiftAlarms } from '../utils/shiftAlarmManager';

export default function BackgroundPermissionModal({ visible, onClose, onPermissionsGranted }) {
  const [loading, setLoading] = useState(false);
  const [fgStatus, setFgStatus] = useState('undetermined');
  const [bgStatus, setBgStatus] = useState('undetermined');
  const [notifStatus, setNotifStatus] = useState('undetermined');
  const [batteryOptDone, setBatteryOptDone] = useState(false);

  const checkLiveStatuses = async () => {
    try {
      const fg = await Location.getForegroundPermissionsAsync().catch(() => ({ status: 'undetermined' }));
      setFgStatus(fg.status);

      const bg = await Location.getBackgroundPermissionsAsync().catch(() => ({ status: 'undetermined' }));
      setBgStatus(bg.status);

      const notif = await Notifications.getPermissionsAsync().catch(() => ({ status: 'undetermined' }));
      setNotifStatus(notif.status);

      const batt = await AsyncStorage.getItem('ems_battery_opt_configured');
      setBatteryOptDone(batt === 'true');
    } catch (e) {
      console.log('Permission check error:', e);
    }
  };

  useEffect(() => {
    if (visible) {
      checkLiveStatuses();
    }
  }, [visible]);

  const requestBatteryOptimization = async () => {
    if (Platform.OS === 'android') {
      try {
        await IntentLauncher.startActivityAsync(
          IntentLauncher.ActivityAction.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
          { data: 'package:com.keltron.mpp.ems' }
        );
        await AsyncStorage.setItem('ems_battery_opt_configured', 'true');
        setBatteryOptDone(true);
      } catch (e) {
        try {
          await IntentLauncher.startActivityAsync(
            IntentLauncher.ActivityAction.IGNORE_BATTERY_OPTIMIZATION_SETTINGS
          );
          await AsyncStorage.setItem('ems_battery_opt_configured', 'true');
          setBatteryOptDone(true);
        } catch (err) {
          Linking.openSettings();
        }
      }
    } else {
      setBatteryOptDone(true);
    }
  };

  const handleStartSetup = async () => {
    setLoading(true);
    try {
      // 1. Notifications permission (for alarms & punch notices)
      try {
        const notifRes = await Notifications.requestPermissionsAsync();
        setNotifStatus(notifRes.status);
      } catch (e) {}

      // 2. Foreground location permission
      const fgRes = await Location.requestForegroundPermissionsAsync();
      setFgStatus(fgRes.status);

      if (fgRes.status !== 'granted') {
        Alert.alert(
          'Location Required',
          'Keltron MPP EMS requires location permission to detect when you enter the plant (500m perimeter). Please grant location access.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Open Settings', onPress: () => Linking.openSettings() }
          ]
        );
        setLoading(false);
        return;
      }

      // 3. Background location permission ("Allow all the time")
      const bgRes = await Location.requestBackgroundPermissionsAsync();
      setBgStatus(bgRes.status);

      if (bgRes.status !== 'granted') {
        Alert.alert(
          'Select "Allow all the time"',
          'To automatically punch in/out when your phone is in your pocket, Android requires selecting "Allow all the time" (എപ്പോഴും അനുവദിക്കുക).\n\nPlease tap Open Settings -> Permissions -> Location -> "Allow all the time".',
          [
            { text: 'Later', style: 'cancel' },
            { text: 'Open Settings', onPress: () => Linking.openSettings() }
          ]
        );
      }

      // 4. Battery Optimization / Background Run exemption
      await requestBatteryOptimization();

      // 5. Initialize background tracking & shift alarms
      if (bgRes.status === 'granted') {
        await setupGeofenceTracking().catch(() => {});
        await scheduleDailyShiftAlarms().catch(() => {});
        if (onPermissionsGranted) onPermissionsGranted();
        Alert.alert(
          '✅ Setup Complete!',
          '24/7 Automatic Punch-In & Out is now active! The app will automatically record your attendance when entering/leaving the Keltron plant (500m radius), even after restarting your phone.',
          [{ text: 'OK', onPress: onClose }]
        );
      } else {
        await checkLiveStatuses();
      }
    } catch (err) {
      Alert.alert('Setup Error', err.message);
    } finally {
      setLoading(false);
    }
  };

  const isAllGranted = bgStatus === 'granted' && fgStatus === 'granted';

  return (
    <Modal visible={visible} animationType="slide" transparent={true} onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.container}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>⚙️ REQUIRED FOR AUTO-PUNCH</Text>
            </View>
            <Text style={styles.title}>24/7 Attendance Setup</Text>
            <Text style={styles.subtitle}>
              ഓട്ടോമാറ്റിക് പഞ്ച്-ഇൻ / ഔട്ട് തടസ്സമില്ലാതെ പ്രവർത്തിക്കാൻ താഴെ കാണുന്ന അനുമതികൾ നൽകുക:
            </Text>
          </View>

          <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
            {/* Step 1: Background Location */}
            <View style={[styles.card, bgStatus === 'granted' ? styles.cardSuccess : styles.cardWarning]}>
              <View style={styles.cardHeader}>
                <Text style={styles.cardIcon}>📍</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>Background Location (500m)</Text>
                  <Text style={styles.cardSub}>"Allow all the time" (എപ്പോഴും അനുവദിക്കുക)</Text>
                </View>
                <View style={[styles.statusPill, bgStatus === 'granted' ? styles.pillSuccess : styles.pillWarning]}>
                  <Text style={[styles.statusText, bgStatus === 'granted' ? styles.textSuccess : styles.textWarning]}>
                    {bgStatus === 'granted' ? 'ACTIVE ✅' : 'REQUIRED ⚠️'}
                  </Text>
                </View>
              </View>
              <Text style={styles.cardDesc}>
                ഫോൺ പോക്കറ്റിൽ ഇരിക്കുമ്പോഴും ആപ്പ് തുറക്കാതെ തന്നെ ഫാക്ടറി ഗേറ്റിൽ എത്തുമ്പോൾ പഞ്ച്-ഇൻ ആകാനും പുറത്തിറങ്ങുമ്പോൾ പഞ്ച്-ഔട്ട് ആകാനും ഇത് അനിവാര്യമാണ്.
              </Text>
            </View>

            {/* Step 2: Background Running / Battery Optimization */}
            <View style={[styles.card, batteryOptDone ? styles.cardSuccess : styles.cardWarning]}>
              <View style={styles.cardHeader}>
                <Text style={styles.cardIcon}>⚡</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>Background Run (ബാറ്ററി സേവർ ഒഴിവാക്കൽ)</Text>
                  <Text style={styles.cardSub}>"Unrestricted / Don't optimize"</Text>
                </View>
                <View style={[styles.statusPill, batteryOptDone ? styles.pillSuccess : styles.pillWarning]}>
                  <Text style={[styles.statusText, batteryOptDone ? styles.textSuccess : styles.textWarning]}>
                    {batteryOptDone ? 'ACTIVE ✅' : 'REQUIRED ⚠️'}
                  </Text>
                </View>
              </View>
              <Text style={styles.cardDesc}>
                ഫോൺ റീസ്റ്റാർട്ട് ചെയ്താലോ സ്‌ക്രീൻ ഓഫ് ആയാലോ ആൻഡ്രോയിഡ് ആപ്പ് ക്ലോസ് ചെയ്യാതിരിക്കാനും കൃത്യസമയത്ത് അലാറങ്ങൾ റിപ്പീറ്റ് ചെയ്യാനും ഇത് സഹായിക്കുന്നു.
              </Text>
            </View>

            {/* Step 3: Notifications & Alarms */}
            <View style={[styles.card, notifStatus === 'granted' ? styles.cardSuccess : styles.cardDefault]}>
              <View style={styles.cardHeader}>
                <Text style={styles.cardIcon}>🔔</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>Shift Reminders & Notifications</Text>
                  <Text style={styles.cardSub}>അലാറങ്ങളും പഞ്ച് അറിയിപ്പുകളും</Text>
                </View>
                <View style={[styles.statusPill, notifStatus === 'granted' ? styles.pillSuccess : styles.pillDefault]}>
                  <Text style={[styles.statusText, notifStatus === 'granted' ? styles.textSuccess : styles.textDefault]}>
                    {notifStatus === 'granted' ? 'ACTIVE ✅' : 'OPTIONAL'}
                  </Text>
                </View>
              </View>
              <Text style={styles.cardDesc}>
                നിങ്ങളുടെ ഷിഫ്റ്റിന് 30 മിനിറ്റ് മുൻപ് ഓർമ്മപ്പെടുത്താനും, ഓട്ടോ-പഞ്ച് നടന്നയുടൻ കൺഫർമേഷൻ മെസ്സേജ് തരാനും.
              </Text>
            </View>

            {/* Help tip */}
            <View style={styles.tipBox}>
              <Text style={styles.tipText}>
                💡 <Text style={{ fontWeight: 'bold', color: '#38bdf8' }}>പ്രധാന ശ്രദ്ധയ്ക്ക്:</Text> ലൊക്കേഷൻ അനുമതി ചോദിക്കുമ്പോൾ <Text style={{ color: '#4ade80', fontWeight: 'bold' }}>"Allow all the time"</Text> എന്നത് തന്നെ തിരഞ്ഞെടുക്കണം.
              </Text>
            </View>
          </ScrollView>

          {/* Action Buttons */}
          <View style={styles.footer}>
            <TouchableOpacity
              style={[styles.primaryBtn, isAllGranted && styles.primaryBtnSuccess]}
              onPress={handleStartSetup}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.primaryBtnText}>
                  {isAllGranted ? '✅ All Permissions Enabled (തുടരുക)' : '🚀 Enable Permissions Now (തുടങ്ങുക)'}
                </Text>
              )}
            </TouchableOpacity>

            <View style={styles.footerRow}>
              <TouchableOpacity
                style={styles.settingsLink}
                onPress={() => Linking.openSettings()}
              >
                <Text style={styles.settingsLinkText}>⚙️ Open Phone Settings</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.laterBtn}
                onPress={onClose}
              >
                <Text style={styles.laterBtnText}>Later (പിന്നീട്)</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  container: {
    width: '100%',
    maxHeight: '90%',
    backgroundColor: '#1e293b',
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: '#334155',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 10,
  },
  header: {
    padding: 20,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(56, 189, 248, 0.15)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
  },
  badgeText: {
    color: '#38bdf8',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  title: {
    color: '#f8fafc',
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 6,
  },
  subtitle: {
    color: '#94a3b8',
    fontSize: 12,
    lineHeight: 18,
  },
  content: {
    padding: 16,
  },
  card: {
    backgroundColor: '#0f172a',
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1.5,
  },
  cardDefault: {
    borderColor: '#334155',
  },
  cardWarning: {
    borderColor: '#f59e0b',
  },
  cardSuccess: {
    borderColor: '#10b981',
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  cardIcon: {
    fontSize: 22,
    marginRight: 10,
  },
  cardTitle: {
    color: '#f8fafc',
    fontSize: 14,
    fontWeight: '700',
  },
  cardSub: {
    color: '#94a3b8',
    fontSize: 11,
    marginTop: 1,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  pillDefault: {
    backgroundColor: 'rgba(148, 163, 184, 0.1)',
    borderColor: '#475569',
  },
  pillWarning: {
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    borderColor: '#f59e0b',
  },
  pillSuccess: {
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    borderColor: '#10b981',
  },
  statusText: {
    fontSize: 9,
    fontWeight: '800',
  },
  textDefault: {
    color: '#94a3b8',
  },
  textWarning: {
    color: '#fbbf24',
  },
  textSuccess: {
    color: '#34d399',
  },
  cardDesc: {
    color: '#cbd5e1',
    fontSize: 11.5,
    lineHeight: 16,
  },
  tipBox: {
    backgroundColor: 'rgba(56, 189, 248, 0.08)',
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.25)',
  },
  tipText: {
    color: '#cbd5e1',
    fontSize: 11,
    lineHeight: 16,
  },
  footer: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: '#334155',
    backgroundColor: '#1e293b',
  },
  primaryBtn: {
    backgroundColor: '#0284c7',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 10,
    shadowColor: '#0284c7',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 4,
  },
  primaryBtnSuccess: {
    backgroundColor: '#059669',
  },
  primaryBtnText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '800',
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  settingsLink: {
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  settingsLinkText: {
    color: '#38bdf8',
    fontSize: 12,
    fontWeight: '600',
  },
  laterBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  laterBtnText: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '600',
  },
});
