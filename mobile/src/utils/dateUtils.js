// ========================================================================
// Keltron MPP EMS — Date & Time Formatting Utilities (Mobile)
// ========================================================================

/**
 * Formats a date string or Date object into human-readable Indian locale format.
 * @param {Date|string|number} date - Input date
 * @param {Intl.DateTimeFormatOptions} options - Custom formatting options
 * @returns {string} Formatted date string
 */
export const formatDate = (date, options = null) => {
  if (!date) return 'N/A';
  const d = new Date(date);
  if (isNaN(d.getTime())) return 'N/A';

  const defaultOptions = {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  };

  return d.toLocaleDateString('en-IN', options || defaultOptions);
};

/**
 * Formats a time string or Date object into 12-hour format (e.g. "07:30 AM").
 * @param {Date|string|number} date - Input date or timestamp
 * @returns {string} Formatted time string
 */
export const formatTime = (date) => {
  if (!date) return '--:--';
  const d = new Date(date);
  if (isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

/**
 * Formats date and time together (e.g. "Mon, Sep 15, 2026 at 07:00 AM").
 * @param {Date|string|number} date - Input date or timestamp
 * @returns {string} Formatted date & time string
 */
export const formatDateTime = (date) => {
  if (!date) return 'N/A';
  const d = new Date(date);
  if (isNaN(d.getTime())) return 'N/A';
  return `${formatDate(d)} at ${formatTime(d)}`;
};

/**
 * Returns YYYY-MM-DD format for input date fields.
 * @param {Date} date
 * @returns {string} YYYY-MM-DD
 */
export const toISODateString = (date = new Date()) => {
  const d = new Date(date);
  return d.toISOString().split('T')[0];
};
