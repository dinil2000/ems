const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const Attendance = require('../models/Attendance');
const Employee = require('../models/Employee');
const Machine = require('../models/Machine');
const MachineLog = require('../models/MachineLog');
const PayrollRecord = require('../models/PayrollRecord');
const PayrollDeduction = require('../models/PayrollDeduction');
const ShiftSchedule = require('../models/ShiftSchedule');
const MaintenanceAlert = require('../models/MaintenanceAlert');
const User = require('../models/User');

// Master list of machines
const MPP_MACHINES = [
  { id: '700', name: 'Winding Machine 700', unit: 'Unit 2', type: 'Winding' },
  { id: '705', name: 'Winding Machine 705', unit: 'Unit 2', type: 'Winding' },
  { id: '701', name: 'Assembly Machine 701', unit: 'Unit 2', type: 'Assembly' },
  { id: '710', name: 'Zinc Spray Machine 710', unit: 'Unit 2', type: 'Zinc Spray' },
  { id: '711', name: 'Zinc Spray Machine 711', unit: 'Unit 2', type: 'Zinc Spray' },
  { id: '765(1)', name: 'Sorting Machine 765(1)', unit: 'Unit 2', type: 'Sorting' },
  { id: '765(2)', name: 'Sorting Machine 765(2)', unit: 'Unit 2', type: 'Sorting' },
  { id: '766', name: 'Sorting Machine 766', unit: 'Unit 2', type: 'Sorting' },
  { id: '0450', name: 'Element Testing 0450', unit: 'Unit 1', type: 'Testing' },
  { id: '0460', name: 'Element Testing 0460', unit: 'Unit 1', type: 'Testing' },
  { id: '0470', name: 'Element Testing 0470', unit: 'Unit 1', type: 'Testing' },
  { id: '0480', name: 'Element Testing 0480', unit: 'Unit 1', type: 'Testing' },
];

// ── MCP Tool Definitions ────────────────────────────────────────────────
const TOOLS = [
  {
    name: 'get_employee_full_details',
    description: 'Get an all-inclusive 360-degree dossier of any employee. Returns personal profile, qualifications, basic salary, daily rate, machine expertise, today\'s live punching status (inside/outside plant), current shift and machine roster assignment, 30-day attendance stats, calculated current month payslip with itemized deductions, recent machine production logs, and maintenance alerts. Accepts token number (e.g. "8356") or employee name (e.g. "Dinil Das").',
    inputSchema: {
      type: 'object',
      properties: {
        identifier: {
          type: 'string',
          description: 'Employee token number (e.g. "8356") or name (e.g. "Dinil Das", "Sujith")',
        },
      },
      required: ['identifier'],
    },
  },
  {
    name: 'get_employee_profile',
    description: 'Look up employee profile: full name, token number, qualification, experience, daily rate, basic salary, machine expertise, gender, unit (Unit 1 / Unit 2), status (Active, Pending Approval, etc.), and contact info. Accepts token number or name.',
    inputSchema: {
      type: 'object',
      properties: {
        tokenNo: {
          type: 'string',
          description: 'Employee token number (e.g. "8356") or name',
        },
      },
      required: ['tokenNo'],
    },
  },
  {
    name: 'search_employees',
    description: 'Search and filter factory employees by name, token number, machine expertise, qualification (ITI / Diploma), employment type (Permanent / Casual), status, or unit.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search string matching employee name or token number',
        },
        machine: {
          type: 'string',
          description: 'Filter by machine expertise (e.g. "700", "Winding", "Metalizing")',
        },
        qualification: {
          type: 'string',
          description: 'Filter by qualification: "ITI" or "Diploma"',
        },
        employmentType: {
          type: 'string',
          description: 'Filter by employment type: "Permanent" or "Casual"',
        },
        status: {
          type: 'string',
          description: 'Filter by status: "Active", "Pending Approval", "On Leave", "Inactive", or "All"',
        },
        unit: {
          type: 'string',
          description: 'Filter by plant unit: "Unit 1" or "Unit 2"',
        },
        limit: {
          type: 'number',
          description: 'Maximum results to return (default 50)',
        },
      },
    },
  },
  {
    name: 'get_today_attendance_roster',
    description: 'Get live factory floor attendance status for today (or a specific date). Shows who is currently present inside the plant on shift, who has punched out, total hours worked, and who punched in late.',
    inputSchema: {
      type: 'object',
      properties: {
        date: {
          type: 'string',
          description: 'Optional date in YYYY-MM-DD format (defaults to today)',
        },
      },
    },
  },
  {
    name: 'get_worker_attendance',
    description: 'Retrieve real-time and historical punch-in and punch-out attendance records for any worker using their token number or name. Shows shift start, punch-in time, punch-out time, total worked hours, overtime (OT) hours, whether late, and geofence verification.',
    inputSchema: {
      type: 'object',
      properties: {
        tokenNo: {
          type: 'string',
          description: 'The employee token number (e.g. "8356") or employee name',
        },
        limit: {
          type: 'number',
          description: 'Number of recent punch records to return (default: 20)',
        },
      },
      required: ['tokenNo'],
    },
  },
  {
    name: 'get_late_punches',
    description: 'List all workers who punched in late, how many minutes late they were, the shift, and whether supervisor approval is pending.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Maximum records to return (default: 30)',
        },
      },
    },
  },
  {
    name: 'get_worker_salary_payroll',
    description: 'Get official Keltron MPP EMS monthly salary slip & calculation. Shows days worked (General, Shift 1, 2, 3), daily basic rate, overtime hours & 2x OT earnings, shift allowances, gross pay, itemized deductions (canteen, festival advance, PF, professional tax, medical insurance), and net take-home salary. Accepts token number or employee name.',
    inputSchema: {
      type: 'object',
      properties: {
        tokenNo: {
          type: 'string',
          description: 'Employee token number (e.g. "8356") or name',
        },
        month: {
          type: 'string',
          description: 'Billing cycle month (format: "YYYY-MM", e.g. "2026-10", or "current")',
        },
      },
      required: ['tokenNo'],
    },
  },
  {
    name: 'get_machine_production_logs',
    description: 'Query machine log book entries: check which machine a worker operated, shift, part number (P.No.), rating (e.g. 10uF 400V), work order number, route card number, quantity produced, quality inspection status (Approved, Rejected, Needs Correction), and supervisor remarks.',
    inputSchema: {
      type: 'object',
      properties: {
        operatorToken: {
          type: 'string',
          description: 'Filter logs by operator token number (e.g. "8356") or name',
        },
        machineId: {
          type: 'string',
          description: 'Filter logs by machine ID (e.g. "700", "705", "710", "765(1)", "0450")',
        },
        date: {
          type: 'string',
          description: 'Filter by date in YYYY-MM-DD format (e.g. "2026-09-18")',
        },
        status: {
          type: 'string',
          description: 'Filter by quality status: "Approved", "Pending Approval", "Rejected", "Needs Correction"',
        },
        limit: {
          type: 'number',
          description: 'Maximum logs to return (default: 30)',
        },
      },
    },
  },
  {
    name: 'get_shift_schedules',
    description: 'Get current published shift schedule notices, shift in-charges, and machine allocations showing which operators are assigned to which machines across Shift 1, Shift 2, Shift 3, and General Shift.',
    inputSchema: {
      type: 'object',
      properties: {
        tokenNo: {
          type: 'string',
          description: 'Optional filter by employee token number',
        },
        machineId: {
          type: 'string',
          description: 'Optional filter by machine ID',
        },
      },
    },
  },
  {
    name: 'get_maintenance_alerts',
    description: 'Get preventive maintenance and cleaning alerts for MPP machines (Central Cleaning for Metalizing every 2 weeks, General Machine Cleaning every 1 month), including next due date, overdue status, who requested, and approval status.',
    inputSchema: {
      type: 'object',
      properties: {
        machineId: {
          type: 'string',
          description: 'Optional machine ID filter (e.g. "700", "765(1)")',
        },
        status: {
          type: 'string',
          description: 'Filter by alert status: "Pending", "Pending Approval", "Overdue", "Completed", "Rejected", or "All"',
        },
      },
    },
  },
  {
    name: 'list_all_employees',
    description: 'Get comprehensive directory of all registered factory workers, supervisors, and admins with token numbers, names, qualifications, daily rates, basic salaries, machine expertise, unit, and status.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'list_mpp_machines',
    description: 'List all production machines in Keltron MPP plant (Unit 1 & Unit 2) with operational status, machine type/category, staff requirements, and last cleaned dates.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'query_ems_data',
    description: 'Universal direct MongoDB query tool allowing unrestricted read access to any collection in the Keltron EMS database. Collections: "employees", "attendance", "machine_logs", "machines", "shifts", "payroll_records", "payroll_deductions", "maintenance", "users". Supports custom filter, sort, projection, and limit.',
    inputSchema: {
      type: 'object',
      properties: {
        collection: {
          type: 'string',
          description: 'Target collection name ("employees", "attendance", "machine_logs", "machines", "shifts", "payroll_records", "payroll_deductions", "maintenance", "users")',
        },
        filter: {
          type: 'object',
          description: 'MongoDB query filter object (e.g. {"status": "Pending Approval"} or {"isLate": true})',
        },
        sort: {
          type: 'object',
          description: 'MongoDB sort object (e.g. {"createdAt": -1})',
        },
        limit: {
          type: 'number',
          description: 'Maximum documents to return (default 20, max 100)',
        },
        projection: {
          type: 'string',
          description: 'Optional space-separated list of fields to return',
        },
      },
      required: ['collection'],
    },
  },
];

// ── Helper: Find Employee by Token Number OR Name ───────────────────────
async function findEmployeeByIdentifier(query) {
  if (!query) return null;
  const clean = String(query).trim();

  // 1. Try exact token match
  let emp = await Employee.findOne({ tokenNo: clean }).lean();
  if (emp) return { single: emp };

  // 2. Try exact name match (case-insensitive)
  emp = await Employee.findOne({ name: { $regex: new RegExp(`^${clean}$`, 'i') } }).lean();
  if (emp) return { single: emp };

  // 3. Try partial regex match on token or name
  const matches = await Employee.find({
    $or: [
      { tokenNo: { $regex: clean, $options: 'i' } },
      { name: { $regex: clean, $options: 'i' } },
    ],
  }).limit(10).lean();

  if (matches.length === 1) {
    return { single: matches[0] };
  } else if (matches.length > 1) {
    return { multiple: matches };
  }
  return null;
}

// ── Helper: Compute Official Keltron Payslip ────────────────────────────
async function computeEmployeePayslip(tokenNo, reqYearMonth = null) {
  const now = new Date();
  const yearMonth = reqYearMonth && reqYearMonth !== 'current'
    ? reqYearMonth
    : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const [reqYear, reqMonth] = yearMonth.split('-').map(Number);
  const cycleStart = new Date(Date.UTC(reqYear, reqMonth - 2, 25, 18, 30, 0, 0));
  const cycleEnd = new Date(Date.UTC(reqYear, reqMonth - 1, 25, 18, 29, 59, 999));

  const [emp, existingDeduction, attendanceRecords] = await Promise.all([
    Employee.findOne({ tokenNo }).lean(),
    PayrollDeduction.findOne({ tokenNo, yearMonth }).lean(),
    Attendance.find({
      tokenNo,
      date: { $gte: cycleStart, $lte: cycleEnd },
      status: { $in: ['Present', 'In Progress', 'Pending Late Approval'] },
    }).sort({ punchIn: 1 }).lean(),
  ]);

  if (!emp) return null;

  const deduction = existingDeduction || {
    tokenNo,
    yearMonth,
    canteenDeduction: 0,
    festivalAdvance: 0,
    providentFund: 0,
    professionalTax: 0,
    medicalInsurance: 0,
    shift1Rate: 30.0,
    shift2Rate: 50.0,
    shift3Rate: 78.0,
  };

  const dayRecordsMap = new Map();
  for (const rec of attendanceRecords) {
    const recordDate = rec.punchIn || rec.date;
    if (!recordDate) continue;
    const istTime = new Date(new Date(recordDate).getTime() + (5.5 * 60 * 60 * 1000));
    const dateKey = istTime.toISOString().split('T')[0];
    if (!dayRecordsMap.has(dateKey)) dayRecordsMap.set(dateKey, []);
    dayRecordsMap.get(dateKey).push(rec);
  }

  let shift1Days = 0, shift2Days = 0, shift3Days = 0, generalDays = 0, totalOTHours = 0;
  for (const [, dayRecs] of dayRecordsMap.entries()) {
    const validRecs = dayRecs.filter(r => (r.totalHours || 0) >= 0.25 || (r.overtimeHours || 0) > 0);
    const activeRecs = validRecs.length > 0 ? validRecs : dayRecs;
    activeRecs.sort((a, b) => ((b.totalHours || 0) + (b.overtimeHours || 0)) - ((a.totalHours || 0) + (a.overtimeHours || 0)));
    const primaryRec = activeRecs[0];

    let dayOT = 0;
    for (const r of activeRecs) dayOT += (r.overtimeHours || 0);
    dayOT = Math.min(8.0, Math.round(dayOT * 100) / 100);
    totalOTHours += dayOT;

    const st = primaryRec.shiftStartTime || '';
    if (st === '07:00') shift1Days += 1;
    else if (st === '15:00') shift2Days += 1;
    else if (st === '23:00') shift3Days += 1;
    else generalDays += 1;
  }

  const dailyRate = emp.dailyRate || 825.94;
  const totalDaysWorked = shift1Days + shift2Days + shift3Days + generalDays;
  const basicEarned = Math.round(totalDaysWorked * dailyRate * 100) / 100;
  const shift1Allowance = shift1Days * (deduction.shift1Rate || 30.0);
  const shift2Allowance = shift2Days * (deduction.shift2Rate || 50.0);
  const shift3Allowance = shift3Days * (deduction.shift3Rate || 78.0);
  const totalShiftAllowance = Math.round((shift1Allowance + shift2Allowance + shift3Allowance) * 100) / 100;
  const coinE = totalDaysWorked > 0 ? 3.5 : 0;
  const overtimeEarned = Math.round(totalOTHours * (dailyRate / 7.5) * 2 * 100) / 100;
  const grossPay = Math.round((basicEarned + totalShiftAllowance + coinE + overtimeEarned + (deduction.specialPay || 0) + (deduction.conveyanceAllowance || 0)) * 100) / 100;
  const totalDeductions = Math.round((
    (deduction.canteenDeduction || 0) +
    (deduction.festivalAdvance || 0) +
    (deduction.providentFund || 0) +
    (deduction.professionalTax || 0) +
    (deduction.medicalInsurance || 0) +
    (deduction.cooperativeDeduction || 0) +
    (deduction.otherDeduction1 || 0) +
    (deduction.otherDeduction2 || 0)
  ) * 100) / 100;
  const netPay = Math.round((grossPay - totalDeductions) * 100) / 100;

  const monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const monthLabel = `${monthNames[reqMonth - 1]} ${reqYear}`;
  const prevMonthIdx = (reqMonth - 2 + 12) % 12;
  const prevYear = reqMonth === 1 ? reqYear - 1 : reqYear;
  const billingCycle = `26 ${monthNames[prevMonthIdx].substring(0, 3)} ${prevYear} – 25 ${monthNames[reqMonth - 1].substring(0, 3)} ${reqYear}`;

  return {
    billingMonth: monthLabel,
    billingCycle,
    tokenNo: emp.tokenNo,
    employeeName: emp.name,
    dailyRate: `₹${dailyRate.toFixed(2)}`,
    daysWorked: {
      totalDays: totalDaysWorked,
      generalShiftDays: generalDays,
      shift1Days,
      shift2Days,
      shift3Days,
    },
    overtimeHours: `${totalOTHours.toFixed(2)} hrs`,
    earnings: {
      basicEarned: `₹${basicEarned.toFixed(2)}`,
      shiftAllowances: `₹${totalShiftAllowance.toFixed(2)}`,
      overtimeEarned: `₹${overtimeEarned.toFixed(2)}`,
      specialPay: `₹${(deduction.specialPay || 0).toFixed(2)}`,
      conveyance: `₹${(deduction.conveyanceAllowance || 0).toFixed(2)}`,
      coinAllowance: `₹${coinE.toFixed(2)}`,
      grossSalary: `₹${grossPay.toFixed(2)}`,
    },
    deductions: {
      canteen: `₹${(deduction.canteenDeduction || 0).toFixed(2)}`,
      festivalAdvance: `₹${(deduction.festivalAdvance || 0).toFixed(2)}`,
      providentFund: `₹${(deduction.providentFund || 0).toFixed(2)}`,
      professionalTax: `₹${(deduction.professionalTax || 0).toFixed(2)}`,
      medicalInsurance: `₹${(deduction.medicalInsurance || 0).toFixed(2)}`,
      cooperative: `₹${(deduction.cooperativeDeduction || 0).toFixed(2)}`,
      otherDeductions: `₹${((deduction.otherDeduction1 || 0) + (deduction.otherDeduction2 || 0)).toFixed(2)}`,
      totalDeductions: `₹${totalDeductions.toFixed(2)}`,
    },
    netTakeHomeSalary: `₹${netPay.toFixed(2)}`,
  };
}

// ── Helper: 360° Comprehensive Dossier for Employee ─────────────────────
async function getEmployeeFull360Details(emp) {
  const tokenNo = emp.tokenNo;

  // 1. User account
  const user = await User.findOne({ employeeToken: tokenNo }).select('email role createdAt').lean();

  // 2. Latest Shift Schedule
  const latestSchedule = await ShiftSchedule.findOne({ status: 'Published' }).sort({ weekStartDate: -1 }).lean();
  let currentShiftAssignment = null;
  if (latestSchedule && Array.isArray(latestSchedule.shifts)) {
    for (const shift of latestSchedule.shifts) {
      if (shift.allocations) {
        for (const alloc of shift.allocations) {
          const isAssigned = (alloc.assignedEmployees || []).some(
            (e) => String(e.tokenNo) === tokenNo || String(e.employeeId) === String(emp._id)
          );
          if (isAssigned) {
            currentShiftAssignment = {
              noticeRefNo: latestSchedule.noticeRefNo,
              weekStartDate: latestSchedule.weekStartDate ? new Date(latestSchedule.weekStartDate).toDateString() : null,
              weekEndDate: latestSchedule.weekEndDate ? new Date(latestSchedule.weekEndDate).toDateString() : null,
              shiftType: shift.shiftType,
              shiftInCharge: shift.shiftInCharge?.name || 'N/A',
              machineId: alloc.machineId,
              machineName: alloc.machineName,
              machineCategory: alloc.category,
            };
            break;
          }
        }
      }
      if (currentShiftAssignment) break;
    }
  }

  // 3. Today's live attendance
  const istDateString = new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' });
  const todayIST = new Date(istDateString);
  const todayStartUTC = new Date(Date.UTC(todayIST.getFullYear(), todayIST.getMonth(), todayIST.getDate() - 1, 18, 30, 0));
  const todayEndUTC = new Date(Date.UTC(todayIST.getFullYear(), todayIST.getMonth(), todayIST.getDate(), 18, 29, 59));

  const todayAttendance = await Attendance.findOne({
    tokenNo,
    date: { $gte: todayStartUTC, $lte: todayEndUTC },
  }).sort({ punchIn: -1 }).lean();

  const liveStatus = {
    punchedInToday: Boolean(todayAttendance?.punchIn),
    currentlyInsidePlant: Boolean(todayAttendance?.punchIn && !todayAttendance?.punchOut),
    punchIn: todayAttendance?.punchIn ? new Date(todayAttendance.punchIn).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Not Punched In',
    punchOut: todayAttendance?.punchOut ? new Date(todayAttendance.punchOut).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }) : (todayAttendance?.punchIn ? 'Currently on Shift (Inside)' : 'N/A'),
    shiftStartTime: todayAttendance?.shiftStartTime || 'N/A',
    totalHoursToday: todayAttendance?.totalHours ? `${todayAttendance.totalHours} hrs` : '0 hrs',
    overtimeToday: todayAttendance?.overtimeHours ? `${todayAttendance.overtimeHours} hrs` : '0 hrs',
    isLate: Boolean(todayAttendance?.isLate),
    lateMinutes: todayAttendance?.lateMinutes || 0,
    status: todayAttendance?.status || 'Not Punched Today',
    geofenceVerified: Boolean(todayAttendance?.punchInLocation?.isGeofencedAutoPunch),
  };

  // 4. Past 30 Days Attendance Stats
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const recentAttendances = await Attendance.find({
    tokenNo,
    date: { $gte: thirtyDaysAgo },
  }).sort({ date: -1 }).limit(30).lean();

  const totalDaysPresent = recentAttendances.filter(a => a.punchIn).length;
  let totalOT30Days = 0;
  let totalWorkedHours30Days = 0;
  let lateCount30Days = 0;
  for (const a of recentAttendances) {
    totalOT30Days += (a.overtimeHours || 0);
    totalWorkedHours30Days += (a.totalHours || 0);
    if (a.isLate) lateCount30Days += 1;
  }

  // 5. Current Month Payslip / Salary
  const currentPayslip = await computeEmployeePayslip(tokenNo);

  // 6. Recent Machine Production Logs
  const recentLogs = await MachineLog.find({ operatorToken: tokenNo })
    .sort({ createdAt: -1 })
    .limit(10)
    .lean();

  const formattedLogs = recentLogs.map(l => ({
    date: l.date ? new Date(l.date).toDateString() : 'N/A',
    shift: l.shift,
    machineId: l.machineId,
    machineName: l.machineName,
    partNo: l.partNo,
    rating: l.rating,
    workOrderNo: l.workOrderNo,
    routeCardNo: l.routeCardNo,
    quantity: l.quantity,
    status: l.status,
    supervisorNotes: l.supervisorNotes || '',
    remarks: l.remarks || '',
  }));

  // 7. Maintenance alerts for machines this employee operates or requested
  const maintenanceAlerts = await MaintenanceAlert.find({
    $or: [
      { machineId: { $in: emp.machineExpertise || [] } },
      { 'requestedBy.tokenNo': tokenNo },
    ],
  }).sort({ nextDueDate: 1 }).limit(5).lean();

  return {
    employeeProfile: {
      tokenNo: emp.tokenNo,
      name: emp.name,
      employmentType: emp.employmentType,
      qualification: emp.qualification,
      experienceYears: emp.experienceYears,
      basicSalary: `₹${emp.basicSalary}`,
      dailyRate: `₹${emp.dailyRate}`,
      machineExpertise: emp.machineExpertise,
      gender: emp.gender,
      unit: emp.unit,
      status: emp.status,
      isShiftInCharge: emp.isShiftInCharge,
      accountRole: user?.role || 'Employee',
      accountEmail: user?.email || 'N/A',
      approvedBy: emp.approvedBy || 'N/A',
      approvedAt: emp.approvedAt ? new Date(emp.approvedAt).toDateString() : 'N/A',
    },
    todayLiveAttendance: liveStatus,
    currentShiftAssignment: currentShiftAssignment || 'No specific machine roster assigned for this week',
    last30DaysAttendanceSummary: {
      totalDaysPresent,
      totalHoursWorked: `${Math.round(totalWorkedHours30Days * 100) / 100} hrs`,
      totalOvertimeHours: `${Math.round(totalOT30Days * 100) / 100} hrs`,
      totalLatePunches: lateCount30Days,
    },
    currentMonthSalaryBreakdown: currentPayslip,
    recentMachineLogs: formattedLogs,
    maintenanceAlerts: maintenanceAlerts.map(m => ({
      machineId: m.machineId,
      alertType: m.alertType,
      nextDueDate: m.nextDueDate ? new Date(m.nextDueDate).toDateString() : 'N/A',
      status: m.status,
    })),
  };
}

// ── Execute MCP Tool directly against MongoDB ───────────────────────────
async function handleToolCall(name, args) {
  switch (name) {
    case 'get_employee_full_details': {
      const idStr = String(args.identifier || args.tokenNo || '').trim();
      if (!idStr) return { error: 'Please provide an employee token number or name.' };

      const found = await findEmployeeByIdentifier(idStr);
      if (!found) {
        return { error: `No employee found matching "${idStr}".` };
      }
      if (found.multiple) {
        return {
          message: `Multiple employees matched "${idStr}". Please specify exact token number:`,
          matchingEmployees: found.multiple.map(m => ({
            tokenNo: m.tokenNo,
            name: m.name,
            unit: m.unit,
            qualification: m.qualification,
          })),
        };
      }

      return await getEmployeeFull360Details(found.single);
    }

    case 'get_employee_profile': {
      const idStr = String(args.tokenNo || args.identifier || '').trim();
      const found = await findEmployeeByIdentifier(idStr);
      if (!found) return { error: `Employee "${idStr}" not found` };
      if (found.multiple) {
        return {
          message: `Multiple matches found for "${idStr}":`,
          matches: found.multiple,
        };
      }
      return found.single;
    }

    case 'search_employees': {
      const filter = {};
      if (args.query) {
        const q = String(args.query).trim();
        filter.$or = [
          { tokenNo: { $regex: q, $options: 'i' } },
          { name: { $regex: q, $options: 'i' } },
        ];
      }
      if (args.machine) filter.machineExpertise = { $regex: String(args.machine).trim(), $options: 'i' };
      if (args.qualification) filter.qualification = args.qualification;
      if (args.employmentType) filter.employmentType = args.employmentType;
      if (args.status && args.status !== 'All') filter.status = args.status;
      if (args.unit) filter.unit = args.unit;

      const limit = Math.min(Number(args.limit) || 50, 100);
      const emps = await Employee.find(filter).sort({ tokenNo: 1 }).limit(limit).lean();

      return {
        totalFound: emps.length,
        employees: emps.map(e => ({
          tokenNo: e.tokenNo,
          name: e.name,
          employmentType: e.employmentType,
          qualification: e.qualification,
          experienceYears: e.experienceYears,
          basicSalary: `₹${e.basicSalary}`,
          dailyRate: `₹${e.dailyRate}`,
          machineExpertise: e.machineExpertise,
          unit: e.unit,
          status: e.status,
          gender: e.gender,
          isShiftInCharge: e.isShiftInCharge,
        })),
      };
    }

    case 'get_today_attendance_roster': {
      const istDateString = new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' });
      const todayIST = new Date(istDateString);
      let startUTC, endUTC;

      if (args.date) {
        const [y, m, d] = args.date.split('-').map(Number);
        startUTC = new Date(Date.UTC(y, m - 1, d - 1, 18, 30, 0));
        endUTC = new Date(Date.UTC(y, m - 1, d, 18, 29, 59));
      } else {
        startUTC = new Date(Date.UTC(todayIST.getFullYear(), todayIST.getMonth(), todayIST.getDate() - 1, 18, 30, 0));
        endUTC = new Date(Date.UTC(todayIST.getFullYear(), todayIST.getMonth(), todayIST.getDate(), 18, 29, 59));
      }

      const records = await Attendance.find({
        date: { $gte: startUTC, $lte: endUTC },
      }).sort({ punchIn: -1 }).lean();

      const allEmployees = await Employee.find({ status: 'Active' }).select('tokenNo name unit designation').lean();
      const empMap = new Map();
      allEmployees.forEach(e => empMap.set(e.tokenNo, e));

      const list = records.map(r => {
        const empInfo = empMap.get(r.tokenNo);
        return {
          tokenNo: r.tokenNo,
          employeeName: empInfo?.name || `Worker #${r.tokenNo}`,
          unit: empInfo?.unit || 'Unit 2',
          punchIn: r.punchIn ? new Date(r.punchIn).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Not Punched In',
          punchOut: r.punchOut ? new Date(r.punchOut).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }) : (r.punchIn ? 'Currently on Shift (Inside)' : 'N/A'),
          shiftStartTime: r.shiftStartTime || 'N/A',
          totalHours: r.totalHours ? `${r.totalHours} hrs` : '0 hrs',
          overtimeHours: r.overtimeHours ? `${r.overtimeHours} hrs` : '0 hrs',
          isLate: Boolean(r.isLate),
          lateMinutes: r.lateMinutes || 0,
          status: r.status,
          geofenceVerified: Boolean(r.punchInLocation?.isGeofencedAutoPunch),
        };
      });

      const onShiftCount = list.filter(l => l.punchOut === 'Currently on Shift (Inside)').length;
      const punchedOutCount = list.filter(l => l.punchOut !== 'Currently on Shift (Inside)' && l.punchIn !== 'Not Punched In').length;
      const lateCount = list.filter(l => l.isLate).length;

      return {
        date: todayIST.toDateString(),
        totalPresentToday: list.length,
        currentlyOnShiftInsidePlant: onShiftCount,
        punchedOutCompleted: punchedOutCount,
        totalLateToday: lateCount,
        roster: list,
      };
    }

    case 'get_worker_attendance': {
      const idStr = String(args.tokenNo || '').trim();
      const limit = Number(args.limit) || 20;

      let token = idStr;
      const found = await findEmployeeByIdentifier(idStr);
      if (found && found.single) {
        token = found.single.tokenNo;
      }

      const records = await Attendance.find({ tokenNo: token })
        .sort({ date: -1 })
        .limit(limit)
        .lean();

      if (!records || records.length === 0) {
        return { message: `No attendance records found for worker token #${token}` };
      }

      const formatted = records.map((r) => ({
        date: r.date ? new Date(r.date).toDateString() : 'N/A',
        punchIn: r.punchIn ? new Date(r.punchIn).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Not Punched',
        punchOut: r.punchOut ? new Date(r.punchOut).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Not Punched',
        shift: r.shift || 'General',
        totalHours: r.totalHours ? `${r.totalHours} hrs` : '0 hrs',
        overtimeHours: r.overtimeHours ? `${r.overtimeHours} hrs` : '0 hrs',
        isLate: Boolean(r.isLate),
        lateMinutes: r.lateMinutes || 0,
        status: r.status,
        geofenceVerified: Boolean(r.punchInLocation?.isGeofencedAutoPunch),
        punchInLocation: r.punchInLocation?.locationName || 'N/A',
      }));

      return {
        tokenNo: token,
        totalRecordsReturned: formatted.length,
        attendanceHistory: formatted,
      };
    }

    case 'get_late_punches': {
      const limit = Number(args.limit) || 30;
      const records = await Attendance.find({ isLate: true })
        .sort({ date: -1 })
        .limit(limit)
        .lean();

      const emps = await Employee.find({}).select('tokenNo name').lean();
      const nameMap = new Map();
      emps.forEach(e => nameMap.set(e.tokenNo, e.name));

      const formatted = records.map((r) => ({
        tokenNo: r.tokenNo,
        employeeName: nameMap.get(r.tokenNo) || 'N/A',
        date: r.date ? new Date(r.date).toDateString() : 'N/A',
        punchIn: r.punchIn ? new Date(r.punchIn).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'N/A',
        lateMinutes: r.lateMinutes || 0,
        shift: r.shiftStartTime || r.shift,
        supervisorApproved: Boolean(r.supervisorApproved),
      }));

      return {
        totalLatePunches: formatted.length,
        latePunches: formatted,
      };
    }

    case 'get_machine_production_logs': {
      const query = {};
      if (args.operatorToken) {
        const opStr = String(args.operatorToken).trim();
        const found = await findEmployeeByIdentifier(opStr);
        query.operatorToken = found?.single ? found.single.tokenNo : opStr;
      }
      if (args.machineId) query.machineId = String(args.machineId).trim();
      if (args.status) query.status = String(args.status).trim();
      if (args.date) {
        const start = new Date(args.date);
        start.setHours(0, 0, 0, 0);
        const end = new Date(args.date);
        end.setHours(23, 59, 59, 999);
        query.date = { $gte: start, $lte: end };
      }

      const limit = Number(args.limit) || 30;
      const logs = await MachineLog.find(query)
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean();

      const formatted = logs.map((l) => ({
        id: l._id,
        date: l.date ? new Date(l.date).toDateString() : 'N/A',
        shift: l.shift,
        operator: `${l.operatorName} (Token #${l.operatorToken})`,
        machine: `${l.machineName} (ID: ${l.machineId})`,
        partNo: l.partNo,
        rating: l.rating,
        workOrderNo: l.workOrderNo,
        routeCardNo: l.routeCardNo,
        quantity: l.quantity,
        qualityStatus: l.status,
        supervisorNotes: l.supervisorNotes || 'None',
        remarks: l.remarks || 'None',
      }));

      return { count: formatted.length, logs: formatted };
    }

    case 'get_worker_salary_payroll': {
      const idStr = String(args.tokenNo || '').trim();
      let token = idStr;
      const found = await findEmployeeByIdentifier(idStr);
      if (found && found.single) {
        token = found.single.tokenNo;
      }

      const payslip = await computeEmployeePayslip(token, args.month || args.cycleId);
      if (payslip) {
        return {
          salarySlip: payslip,
        };
      }

      // Fallback to stored PayrollRecords
      const records = await PayrollRecord.find({ tokenNo: token })
        .sort({ createdAt: -1 })
        .limit(6)
        .lean();

      if (records && records.length > 0) {
        return { tokenNo: token, salaryHistory: records };
      }
      return { message: `No payroll records on file for Token #${token}` };
    }

    case 'get_shift_schedules': {
      const schedule = await ShiftSchedule.findOne({ status: 'Published' }).sort({ weekStartDate: -1 }).lean();
      if (!schedule) return { message: 'No published shift schedules found.' };

      let shifts = schedule.shifts || [];
      if (args.tokenNo) {
        const token = String(args.tokenNo).trim();
        shifts = shifts.filter(s =>
          (s.allocations || []).some(a =>
            (a.assignedEmployees || []).some(e => String(e.tokenNo) === token)
          )
        );
      }
      if (args.machineId) {
        const mId = String(args.machineId).trim();
        shifts = shifts.map(s => ({
          ...s,
          allocations: (s.allocations || []).filter(a => String(a.machineId) === mId),
        })).filter(s => s.allocations.length > 0);
      }

      return {
        noticeRefNo: schedule.noticeRefNo,
        unit: schedule.unit,
        weekStartDate: schedule.weekStartDate ? new Date(schedule.weekStartDate).toDateString() : 'N/A',
        weekEndDate: schedule.weekEndDate ? new Date(schedule.weekEndDate).toDateString() : 'N/A',
        shifts,
      };
    }

    case 'get_maintenance_alerts': {
      const query = {};
      if (args.machineId) query.machineId = String(args.machineId).trim();
      if (args.status && args.status !== 'All') query.status = args.status;
      const alerts = await MaintenanceAlert.find(query).sort({ nextDueDate: 1 }).limit(30).lean();

      return {
        totalAlerts: alerts.length,
        alerts: alerts.map(a => ({
          id: a._id,
          machineId: a.machineId,
          machineCategory: a.machineCategory,
          alertType: a.alertType,
          frequencyDays: a.frequencyDays,
          lastCleanedDate: a.lastCleanedDate ? new Date(a.lastCleanedDate).toDateString() : 'N/A',
          nextDueDate: a.nextDueDate ? new Date(a.nextDueDate).toDateString() : 'N/A',
          isOverdue: a.nextDueDate ? new Date(a.nextDueDate) < new Date() : false,
          status: a.status,
          requestedBy: a.requestedBy?.name || 'N/A',
          approvedBy: a.approvedBy?.name || 'N/A',
          notes: a.notes || '',
        })),
      };
    }

    case 'list_all_employees': {
      const emps = await Employee.find({}).sort({ tokenNo: 1 }).lean();
      return {
        totalCount: emps.length,
        employees: emps.map((e) => ({
          tokenNo: e.tokenNo,
          name: e.name,
          employmentType: e.employmentType,
          qualification: e.qualification,
          experienceYears: e.experienceYears,
          basicSalary: `₹${e.basicSalary}`,
          dailyRate: `₹${e.dailyRate}`,
          machineExpertise: e.machineExpertise,
          unit: e.unit,
          status: e.status,
          gender: e.gender,
          isShiftInCharge: e.isShiftInCharge,
        })),
      };
    }

    case 'list_mpp_machines': {
      const dbMachines = await Machine.find({}).lean();
      if (dbMachines && dbMachines.length > 0) {
        return {
          totalMachines: dbMachines.length,
          machines: dbMachines.map(m => ({
            machineId: m.machineId,
            name: m.name,
            category: m.category,
            unit: m.unit,
            minStaffRequired: m.minStaffRequired,
            status: m.status,
            lastCentralCleaned: m.lastCentralCleaned ? new Date(m.lastCentralCleaned).toDateString() : 'N/A',
            lastGeneralCleaned: m.lastGeneralCleaned ? new Date(m.lastGeneralCleaned).toDateString() : 'N/A',
          })),
        };
      }
      return { totalMachines: MPP_MACHINES.length, machines: MPP_MACHINES };
    }

    case 'query_ems_data': {
      const collectionName = String(args.collection || '').toLowerCase().trim();
      let filter = {};
      if (typeof args.filter === 'object' && args.filter !== null) {
        filter = args.filter;
      } else if (typeof args.filter === 'string') {
        try { filter = JSON.parse(args.filter); } catch (e) {}
      }
      let sort = { createdAt: -1 };
      if (typeof args.sort === 'object' && args.sort !== null) {
        sort = args.sort;
      }
      const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 100);

      let Model;
      switch (collectionName) {
        case 'employees': Model = Employee; break;
        case 'attendance': Model = Attendance; break;
        case 'machine_logs': Model = MachineLog; break;
        case 'machines': Model = Machine; break;
        case 'shifts': Model = ShiftSchedule; break;
        case 'payroll_records': Model = PayrollRecord; break;
        case 'payroll_deductions': Model = PayrollDeduction; break;
        case 'maintenance': Model = MaintenanceAlert; break;
        case 'users': Model = User; break;
        default:
          return { error: `Invalid collection name: "${collectionName}". Allowed: employees, attendance, machine_logs, machines, shifts, payroll_records, payroll_deductions, maintenance, users` };
      }

      let query = Model.find(filter).sort(sort).limit(limit);
      if (args.projection && typeof args.projection === 'string') {
        query = query.select(args.projection);
      }
      const results = await query.lean();
      return {
        collection: collectionName,
        returnedCount: results.length,
        data: results,
      };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// Active SSE sessions
const activeSessions = new Map();

// Helper to handle JSON-RPC messages
async function handleJsonRpc(body) {
  const { id, method, params } = body || {};

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: {
          name: 'keltron-mpp-ems',
          version: '2.0.0',
        },
      },
    };
  }

  if (method === 'notifications/initialized') {
    return null;
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: TOOLS },
    };
  }

  if (method === 'tools/call') {
    const { name, arguments: args } = params || {};
    try {
      const result = await handleToolCall(name, args || {});
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify(result, null, 2),
            },
          ],
        },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32603,
          message: err.message,
        },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: {
      code: -32601,
      message: `Method not found: ${method}`,
    },
  };
}

// GET /api/mcp - Handles SSE handshake or info
router.get('/', (req, res) => {
  const accept = req.headers['accept'] || '';
  if (accept.includes('text/event-stream') || req.query.transport === 'sse') {
    const sessionId = crypto.randomUUID();
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });

    const endpointUrl = `https://mppems.vercel.app/api/mcp/messages?sessionId=${sessionId}`;
    res.write(`event: endpoint\ndata: ${endpointUrl}\n\n`);

    activeSessions.set(sessionId, res);

    req.on('close', () => {
      activeSessions.delete(sessionId);
    });
    return;
  }

  // Fallback info
  res.json({
    name: 'Keltron MPP EMS MCP Server',
    version: '2.0.0',
    status: 'running',
    transport: ['sse', 'streamable-http', 'json-rpc-post'],
    endpoints: {
      sse: 'https://mppems.vercel.app/api/mcp',
      messages: 'https://mppems.vercel.app/api/mcp/messages',
      direct: 'https://mppems.vercel.app/api/mcp',
    },
    toolsCount: TOOLS.length,
    tools: TOOLS.map(t => t.name),
  });
});

// POST /api/mcp or /api/mcp/messages - Handles JSON-RPC
router.post(['/', '/messages'], async (req, res) => {
  const sessionId = req.query.sessionId;
  const body = req.body;

  const response = await handleJsonRpc(body);

  if (sessionId && activeSessions.has(sessionId)) {
    const sseRes = activeSessions.get(sessionId);
    if (response) {
      sseRes.write(`event: message\ndata: ${JSON.stringify(response)}\n\n`);
    }
  }

  if (response) {
    return res.json(response);
  }
  res.status(202).end();
});

module.exports = router;
