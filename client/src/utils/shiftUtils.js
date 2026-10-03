// ========================================================================
// Keltron MPP EMS — Shift Configurations & Billing Cycle Utilities
// ========================================================================

export const SHIFT_CONFIG = {
  shift1: {
    id: 'shift1',
    name: 'Shift 1 (1st Shift)',
    timeRange: '07:00 AM – 03:00 PM',
    code: '07:00',
    color: '#f59e0b', // Amber/Gold
    bgLight: 'rgba(245, 158, 11, 0.12)',
    border: '#f59e0b'
  },
  shift2: {
    id: 'shift2',
    name: 'Shift 2 (2nd Shift)',
    timeRange: '03:00 PM – 11:00 PM',
    code: '15:00',
    color: '#38bdf8', // Sky Blue
    bgLight: 'rgba(56, 189, 248, 0.12)',
    border: '#38bdf8'
  },
  shift3: {
    id: 'shift3',
    name: 'Shift 3 (Night Shift)',
    timeRange: '11:00 PM – 07:00 AM',
    code: '23:00',
    color: '#a855f7', // Purple
    bgLight: 'rgba(168, 85, 247, 0.12)',
    border: '#a855f7'
  },
  general: {
    id: 'general',
    name: 'General Shift',
    timeRange: '08:30 AM – 04:30 PM',
    code: '08:30',
    color: '#10b981', // Emerald Green
    bgLight: 'rgba(16, 185, 129, 0.12)',
    border: '#10b981'
  }
};

/**
 * Generates Keltron 26th-to-25th billing cycles dynamically.
 * @param {number} count - Number of previous cycles to include (default: 4)
 */
export const generateBillingCycles = (count = 4) => {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();

  const cycles = [];

  let baseMonth = currentMonth;
  let baseYear = currentYear;
  if (now.getDate() < 26) {
    baseMonth -= 1;
    if (baseMonth < 0) {
      baseMonth = 11;
      baseYear -= 1;
    }
  }

  for (let i = 0; i < count; i++) {
    let startM = baseMonth - i;
    let startY = baseYear;
    while (startM < 0) {
      startM += 12;
      startY -= 1;
    }

    let endM = startM + 1;
    let endY = startY;
    if (endM > 11) {
      endM = 0;
      endY += 1;
    }

    const startDate = new Date(startY, startM, 26, 0, 0, 0);
    const endDate = new Date(endY, endM, 25, 23, 59, 59);

    const startMonthName = startDate.toLocaleDateString('en-US', { month: 'short' });
    const endMonthName = endDate.toLocaleDateString('en-US', { month: 'short' });

    const label = i === 0
      ? `Current (${startMonthName} 26 – ${endMonthName} 25)`
      : `${startMonthName} 26 – ${endMonthName} 25`;

    cycles.push({
      id: i === 0 ? 'current' : `cycle_${startY}_${startM}`,
      label,
      startDate,
      endDate,
      isCurrent: i === 0
    });
  }

  cycles.push({
    id: 'all',
    label: 'All Time History',
    startDate: new Date(2020, 0, 1),
    endDate: new Date(2030, 11, 31),
    isCurrent: false
  });

  return cycles;
};

/**
 * Calculates shift distribution, hours, and OT totals from attendance records.
 * @param {Array} records - Filtered attendance records
 */
export const calculateShiftStats = (records = []) => {
  let s1 = 0, s2 = 0, s3 = 0, gen = 0;
  let s1Hours = 0, s2Hours = 0, s3Hours = 0, genHours = 0;
  let totalWorkHours = 0;
  let totalOTHours = 0;
  let onTimeCount = 0;
  let lateCount = 0;

  records.forEach(r => {
    const st = r.shiftStartTime || '';
    const wHrs = parseFloat(r.totalHours || (r.punchIn ? 7.5 : 0));
    const ot = parseFloat(r.overtimeHours || 0);

    totalWorkHours += wHrs;
    totalOTHours += ot;

    if (r.isLate) lateCount++;
    else onTimeCount++;

    if (st === '07:00' || st.includes('Shift 1') || st.includes('1st')) {
      s1++;
      s1Hours += wHrs;
    } else if (st === '15:00' || st.includes('Shift 2') || st.includes('2nd')) {
      s2++;
      s2Hours += wHrs;
    } else if (st === '23:00' || st.includes('Shift 3') || st.includes('3rd') || st.includes('Night')) {
      s3++;
      s3Hours += wHrs;
    } else {
      gen++;
      genHours += wHrs;
    }
  });

  const totalShifts = records.length;
  const computePct = (count) => (totalShifts > 0 ? parseFloat(((count / totalShifts) * 100).toFixed(1)) : 0);

  const baseShifts = [
    { ...SHIFT_CONFIG.shift1, count: s1, percentage: computePct(s1), hours: parseFloat(s1Hours.toFixed(1)) },
    { ...SHIFT_CONFIG.shift2, count: s2, percentage: computePct(s2), hours: parseFloat(s2Hours.toFixed(1)) },
    { ...SHIFT_CONFIG.shift3, count: s3, percentage: computePct(s3), hours: parseFloat(s3Hours.toFixed(1)) },
    { ...SHIFT_CONFIG.general, count: gen, percentage: computePct(gen), hours: parseFloat(genHours.toFixed(1)) }
  ];

  let acc = 0;
  const shifts = baseShifts.map(s => {
    const offset = acc;
    acc += s.percentage;
    return { ...s, offset };
  });

  return {
    totalShifts,
    totalWorkHours: parseFloat(totalWorkHours.toFixed(1)),
    totalOTHours: parseFloat(totalOTHours.toFixed(1)),
    onTimeCount,
    lateCount,
    onTimeRate: totalShifts > 0 ? Math.round((onTimeCount / totalShifts) * 100) : 100,
    shifts
  };
};
