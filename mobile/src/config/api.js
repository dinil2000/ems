import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';

// Production Vercel Cloud Backend API
export const VERCEL_CLOUD_API = 'https://mppems.vercel.app/api';
export const DEFAULT_LAN_IP = 'http://10.174.154.52:5000/api';
export const EMULATOR_IP = 'http://10.0.2.2:5000/api';
export const LOCALHOST_IP = 'http://localhost:5000/api';

/**
 * Returns prioritized list of backend API URLs with cached working URL first.
 */
export const getApiUrlList = async () => {
  const urlList = [];
  try {
    const activeUrl = await AsyncStorage.getItem('ems_active_api_url');
    if (activeUrl) urlList.push(activeUrl);

    const customUrl = await AsyncStorage.getItem('ems_custom_api_url');
    if (customUrl && !urlList.includes(customUrl)) {
      urlList.push(customUrl);
    }
  } catch (e) {}

  const defaults = [VERCEL_CLOUD_API, DEFAULT_LAN_IP, EMULATOR_IP, LOCALHOST_IP];
  for (const def of defaults) {
    if (!urlList.includes(def)) {
      urlList.push(def);
    }
  }

  return urlList;
};

/**
 * Centralized API Client with multi-URL failover, retry, and active URL caching.
 * @param {string} method - 'GET' | 'POST' | 'PUT' | 'DELETE'
 * @param {string} path - Endpoint path (e.g. '/attendance/punch-in')
 * @param {any} data - Request body
 * @param {object} options - Axios request options (timeout, headers, etc.)
 */
export const apiCallWithFailover = async (method, path, data = null, options = {}) => {
  const urls = await getApiUrlList();
  const defaultTimeout = method.toUpperCase() === 'GET' ? 7000 : 9000;
  const timeout = options.timeout || defaultTimeout;

  let lastErr = null;

  for (const baseUrl of urls) {
    try {
      const fullUrl = `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
      const config = {
        ...options,
        timeout,
      };

      let res;
      const m = method.toUpperCase();
      if (m === 'GET') {
        res = await axios.get(fullUrl, config);
      } else if (m === 'POST') {
        res = await axios.post(fullUrl, data, config);
      } else if (m === 'PUT') {
        res = await axios.put(fullUrl, data, config);
      } else if (m === 'DELETE') {
        res = await axios.delete(fullUrl, config);
      } else {
        res = await axios({ method: m, url: fullUrl, data, ...config });
      }

      if (res && (res.data !== undefined && res.data !== null)) {
        // Cache successful URL for future requests
        AsyncStorage.setItem('ems_active_api_url', baseUrl).catch(() => {});
        return res;
      }
    } catch (err) {
      lastErr = err;
      // Do NOT retry fallback URLs (dead LAN/localhost) when a server responded with a 4xx error
      // (e.g. invalid credentials / validation error). Return the real error immediately.
      if (err?.response && err.response.status >= 400 && err.response.status < 500) {
        throw err;
      }
    }
  }

  throw lastErr || new Error(`All backend endpoints failed for ${method} ${path}`);
};

export const apiGet = (path, options) => apiCallWithFailover('GET', path, null, options);
export const apiPost = (path, data, options) => apiCallWithFailover('POST', path, data, options);
export const apiPut = (path, data, options) => apiCallWithFailover('PUT', path, data, options);
export const apiDelete = (path, options) => apiCallWithFailover('DELETE', path, null, options);
