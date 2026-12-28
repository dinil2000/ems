import React, { useState, useEffect, useCallback } from 'react';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, View, Text, TouchableOpacity, ActivityIndicator, BackHandler, Alert, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { checkForUpdate, openUpdateDownload, getInstalledVersion } from './src/utils/updateChecker';

// Ensure TaskManager background tasks are defined globally at root level
import './src/utils/geofence';

import LoginScreen from './src/screens/LoginScreen';
import HomeScreen from './src/screens/HomeScreen';
import ShiftNoticeScreen from './src/screens/ShiftNoticeScreen';
import PayrollScreen from './src/screens/PayrollScreen';
import MaintenanceScreen from './src/screens/MaintenanceScreen';
import AdminScreen from './src/screens/AdminScreen';
import ProfileScreen from './src/screens/ProfileScreen';
import AttendanceHistoryScreen from './src/screens/AttendanceHistoryScreen';
import MachineLogScreen from './src/screens/MachineLogScreen';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, info) {
    console.error('ErrorBoundary caught:', error, info);
  }
  render() {
    if (this.state.hasError) {
      return (
        <View style={{ flex: 1, backgroundColor: '#0f172a', justifyContent: 'center', alignItems: 'center', padding: 24 }}>
          <Text style={{ fontSize: 36, marginBottom: 12 }}>⚠️</Text>
          <Text style={{ fontSize: 18, fontWeight: 'bold', color: '#f8fafc', marginBottom: 8, textAlign: 'center' }}>
            Dashboard Notice
          </Text>
          <Text style={{ fontSize: 13, color: '#94a3b8', marginBottom: 20, textAlign: 'center' }}>
            {this.state.error?.message || 'A temporary screen error occurred.'}
          </Text>
          <TouchableOpacity
            style={{ backgroundColor: '#0284c7', paddingVertical: 12, paddingHorizontal: 24, borderRadius: 8, marginBottom: 12 }}
            onPress={() => this.setState({ hasError: false, error: null })}
          >
            <Text style={{ color: '#ffffff', fontWeight: 'bold' }}>🔄 Reload Dashboard</Text>
          </TouchableOpacity>
          {this.props.onResetToLogin && (
            <TouchableOpacity
              style={{ backgroundColor: '#334155', paddingVertical: 10, paddingHorizontal: 20, borderRadius: 8, borderWidth: 1, borderColor: '#475569' }}
              onPress={() => {
                this.setState({ hasError: false, error: null });
                this.props.onResetToLogin();
              }}
            >
              <Text style={{ color: '#e2e8f0', fontWeight: '600' }}>🔑 Reset & Open Login</Text>
            </TouchableOpacity>
          )}
        </View>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [currentScreen, setCurrentScreen] = useState('home'); // 'home', 'history', 'notice', 'payroll', 'maintenance', 'admin', 'profile'

  // ── In-App Update State ──
  const [updateInfo, setUpdateInfo] = useState(null); // { isUpdateAvailable, latestVersion, ... }
  const [updateDismissed, setUpdateDismissed] = useState(false);

  // ── Check for app updates on launch (delayed to not block startup) ──
  useEffect(() => {
    const doUpdateCheck = async () => {
      try {
        const result = await checkForUpdate();
        if (result && result.isUpdateAvailable) {
          setUpdateInfo(result);
        }
      } catch (e) {
        console.log('Update check failed silently:', e.message);
      }
    };
    // Delay update check by 6 seconds to ensure ultra-smooth app startup
    const timer = setTimeout(doUpdateCheck, 6000);
    return () => clearTimeout(timer);
  }, []);

  // ── Handle update download & install ──
  const handleDownloadUpdate = useCallback(() => {
    openUpdateDownload(updateInfo?.downloadUrl);
    setUpdateDismissed(true);
  }, [updateInfo]);

  useEffect(() => {
    let isMounted = true;
    const safetyTimer = setTimeout(() => {
      if (isMounted) setLoading(false);
    }, 3000);

    const checkSession = async () => {
      try {
        const savedUser = await AsyncStorage.getItem('ems_user');
        const savedToken = await AsyncStorage.getItem('ems_token');
        if (savedUser && savedToken) {
          const parsedUser = JSON.parse(savedUser);
          if (parsedUser && typeof parsedUser === 'object' && parsedUser.employeeToken) {
            if (isMounted) setUser(parsedUser);
          } else {
            await AsyncStorage.multiRemove(['ems_token', 'ems_user']).catch(() => {});
          }
        }
      } catch (e) {
        console.error('Session restoration error:', e);
        await AsyncStorage.multiRemove(['ems_token', 'ems_user']).catch(() => {});
      } finally {
        clearTimeout(safetyTimer);
        if (isMounted) setLoading(false);
      }
    };
    checkSession();

    return () => {
      isMounted = false;
      clearTimeout(safetyTimer);
    };
  }, []);

  // Hardware Back Button Event Listener for Android
  useEffect(() => {
    const onBackPress = () => {
      if (currentScreen !== 'home') {
        setCurrentScreen('home');
        return true;
      } else {
        Alert.alert(
          'Exit Application',
          'Are you sure you want to exit the Keltron EMS application?',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Exit App', onPress: () => BackHandler.exitApp() }
          ]
        );
        return true;
      }
    };

    const backHandler = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => backHandler.remove();
  }, [currentScreen]);

  const handleLogout = async () => {
    try {
      await AsyncStorage.multiRemove([
        'ems_token',
        'ems_user',
        'ems_is_on_shift',
        'ems_outside_consecutive_count',
      ]);
    } catch (e) {}
    setUser(null);
    setCurrentScreen('home');
  };

  const handleExitApp = () => {
    Alert.alert(
      'Exit Application',
      'Are you sure you want to exit the Keltron EMS application?',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Exit App', onPress: () => BackHandler.exitApp() }
      ]
    );
  };

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#38bdf8" />
      </View>
    );
  }

  if (!user) {
    return <LoginScreen onLoginSuccess={(loggedInUser) => setUser(loggedInUser)} />;
  }

  const isSiteAdmin = user.role === 'SiteAdmin';

  const getScreenHeaderTitle = () => {
    switch (currentScreen) {
      case 'history': return '📊 Attendance & Cycle Graph';
      case 'notice': return '📅 Weekly Shift Notice';
      case 'payroll': return '💰 Monthly Payslip & OT';
      case 'maintenance': return '🔧 Machine Cleaning Alerts';
      case 'machinelogs': return '📖 Machine Log Book';
      case 'admin': return '🛡️ Master Admin Console';
      case 'profile': return '👤 Employee Profile';
      default: return 'Keltron MPP EMS';
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar style="light" />

      {/* Clean Modern Top App Bar */}
      <View style={styles.topAppBar}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={styles.logoBadge}>
            <Text style={styles.logoText}>KELTRON</Text>
            <Text style={styles.logoSubText}>കെൽട്രോൺ</Text>
          </View>
          <View>
            <Text style={{ fontSize: 13, fontWeight: '800', color: '#f8fafc' }}>
              {currentScreen === 'home' ? 'Keltron MPP EMS' : getScreenHeaderTitle()}
            </Text>
            <Text style={{ fontSize: 9, color: '#06b6d4', fontWeight: '600' }}>Kannur Unit • 500m Geofence</Text>
          </View>
        </View>

        <TouchableOpacity onPress={handleExitApp} style={styles.appBarExitBtn}>
          <Text style={styles.appBarExitText}>🚪 Exit</Text>
        </TouchableOpacity>
      </View>

      {/* ── Update Available Banner ─────────────────────────── */}
      {updateInfo && updateInfo.isUpdateAvailable && !updateDismissed && (
        <View style={styles.updateBanner}>
          <View style={styles.updateBannerContent}>
            <View style={{ flex: 1 }}>
              <Text style={styles.updateBannerTitle}>
                🔄 Update Available — v{updateInfo.latestVersion}
              </Text>
              <Text style={styles.updateBannerSubtitle}>
                Installed: v{updateInfo.installedVersion} → New: v{updateInfo.latestVersion}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.updateDismissBtn}
              onPress={() => setUpdateDismissed(true)}
            >
              <Text style={{ color: '#94a3b8', fontSize: 16, fontWeight: '700' }}>✕</Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={styles.updateDownloadBtn}
            onPress={handleDownloadUpdate}
          >
            <Text style={styles.updateDownloadBtnText}>
              ⬇️ Download & Update to v{updateInfo.latestVersion}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Screen Views */}
      <View style={{ flex: 1 }}>
        <ErrorBoundary onResetToLogin={handleLogout}>
          {currentScreen === 'home' && (
            <HomeScreen
              user={user}
              onLogout={handleLogout}
              onNavigate={(screen) => setCurrentScreen(screen)}
            />
          )}

          {currentScreen === 'history' && (
            <AttendanceHistoryScreen user={user} onBack={() => setCurrentScreen('home')} />
          )}

          {currentScreen === 'notice' && (
            <ShiftNoticeScreen user={user} onBack={() => setCurrentScreen('home')} />
          )}

          {currentScreen === 'payroll' && (
            <PayrollScreen user={user} onBack={() => setCurrentScreen('home')} />
          )}

          {currentScreen === 'maintenance' && (
            <MaintenanceScreen user={user} onBack={() => setCurrentScreen('home')} />
          )}

          {currentScreen === 'machinelogs' && (
            <MachineLogScreen user={user} onBack={() => setCurrentScreen('home')} />
          )}

          {currentScreen === 'admin' && (
            <AdminScreen user={user} onBack={() => setCurrentScreen('home')} />
          )}

          {currentScreen === 'profile' && (
            <ProfileScreen
              user={user}
              onBack={() => setCurrentScreen('home')}
              onNavigate={(screen) => setCurrentScreen(screen)}
              onUserUpdate={(updatedUser) => setUser(updatedUser)}
            />
          )}
        </ErrorBoundary>
      </View>

      {/* ── Beautiful Rearranged 5-Tab Bottom Navigation Bar ─────────── */}
      <View style={styles.tabBar}>
        <TouchableOpacity
          style={[styles.tabItem, currentScreen === 'home' && styles.tabActive]}
          onPress={() => setCurrentScreen('home')}
        >
          <Text style={styles.tabIcon}>🏠</Text>
          <Text style={[styles.tabText, currentScreen === 'home' && styles.tabTextActive]}>Home</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabItem, currentScreen === 'history' && styles.tabActive]}
          onPress={() => setCurrentScreen('history')}
        >
          <Text style={styles.tabIcon}>📊</Text>
          <Text style={[styles.tabText, currentScreen === 'history' && styles.tabTextActive]}>Attendance</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabItem, currentScreen === 'notice' && styles.tabActive]}
          onPress={() => setCurrentScreen('notice')}
        >
          <Text style={styles.tabIcon}>📅</Text>
          <Text style={[styles.tabText, currentScreen === 'notice' && styles.tabTextActive]}>Shifts</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabItem, currentScreen === 'payroll' && styles.tabActive]}
          onPress={() => setCurrentScreen('payroll')}
        >
          <Text style={styles.tabIcon}>💰</Text>
          <Text style={[styles.tabText, currentScreen === 'payroll' && styles.tabTextActive]}>Payroll</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabItem, currentScreen === 'profile' && styles.tabActive]}
          onPress={() => setCurrentScreen('profile')}
        >
          <Text style={styles.tabIcon}>👤</Text>
          <Text style={[styles.tabText, currentScreen === 'profile' && styles.tabTextActive]}>Profile</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0f172a',
  },
  loadingContainer: {
    flex: 1,
    backgroundColor: '#0f172a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topAppBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#1e293b',
    paddingTop: 45,
    paddingBottom: 10,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  logoBadge: {
    backgroundColor: '#0284c7',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoText: {
    color: '#ffffff',
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  logoSubText: {
    color: '#e0f2fe',
    fontSize: 7,
    fontWeight: '700',
  },
  appBarExitBtn: {
    backgroundColor: 'rgba(244, 63, 94, 0.15)',
    borderWidth: 1,
    borderColor: '#f43f5e',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  appBarExitText: {
    color: '#f87171',
    fontSize: 11,
    fontWeight: '700',
  },
  tabBar: {
    width: '100%',
    flexDirection: 'row',
    backgroundColor: '#1e293b',
    borderTopWidth: 1,
    borderTopColor: '#334155',
    paddingBottom: Platform.OS === 'android' ? 12 : 24,
    paddingTop: 8,
    paddingHorizontal: 4,
    justifyContent: 'space-evenly',
    alignItems: 'center',
    elevation: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.3,
    shadowRadius: 5,
  },
  tabItem: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 2,
    borderRadius: 8,
    marginHorizontal: 2,
  },
  tabActive: {
    backgroundColor: 'rgba(2, 132, 199, 0.25)',
    borderTopWidth: 2,
    borderTopColor: '#38bdf8',
  },
  tabIcon: {
    fontSize: 18,
    marginBottom: 2,
    textAlign: 'center',
  },
  tabText: {
    fontSize: 10,
    color: '#94a3b8',
    fontWeight: '600',
    textAlign: 'center',
  },
  tabTextActive: {
    color: '#38bdf8',
    fontWeight: '800',
  },

  // ── Update Banner Styles ──
  updateBanner: {
    backgroundColor: '#0c4a6e',
    borderBottomWidth: 1,
    borderBottomColor: '#0284c7',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  updateBannerContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  updateBannerTitle: {
    color: '#38bdf8',
    fontSize: 13,
    fontWeight: '800',
  },
  updateBannerSubtitle: {
    color: '#7dd3fc',
    fontSize: 10,
    fontWeight: '600',
    marginTop: 2,
  },
  updateDismissBtn: {
    padding: 6,
    marginLeft: 8,
  },
  updateProgressContainer: {
    height: 18,
    backgroundColor: '#1e3a5f',
    borderRadius: 9,
    marginTop: 8,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  updateProgressBar: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: '#0284c7',
    borderRadius: 9,
  },
  updateProgressText: {
    color: '#e0f2fe',
    fontSize: 10,
    fontWeight: '700',
    textAlign: 'center',
    zIndex: 1,
  },
  updateDownloadBtn: {
    backgroundColor: '#0284c7',
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 16,
    marginTop: 8,
    alignItems: 'center',
  },
  updateDownloadBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '800',
  },
});
