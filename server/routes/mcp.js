const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const Attendance = require('../models/Attendance');
const Employee = require('../models/Employee');
const Machine = require('../models/Machine');
const MachineLog = require('../models/MachineLog');
const PayrollRecord = require('../models/PayrollRecord');
const ShiftSchedule = require('../models/ShiftSchedule');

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

// MCP Tool Definitions
const TOOLS = [
  {
    name: 'get_worker_attendance',
    description: 'Retrieve real-time and historical punch-in and punch-out attendance records for any worker using their token number. Shows shift start, punch-in time, punch-out time, total worked hours, overtime (OT) hours, whether late, and geofence verification.',
    inputSchema: {
      type: 'object',
      properties: {
        tokenNo: {
          type: 'string',
          description: 'The employee token number (e.g. "8356", "8709")',
        },
        limit: {
          type: 'number',
          description: 'Number of recent punch records to return (default: 15)',
        },
      },
      required: ['tokenNo'],
    },
  },
  {
    name: 'get_late_punches',
    description: 'List all workers who punched in late, how many minutes late they were, the date/shift, and whether supervisor approval is pending.',
    inputSchema: {
      type: 'object',
      properties: {},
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
          description: 'Filter logs by operator token number (e.g. "8356")',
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
      },
    },
  },
  {
    name: 'get_worker_salary_payroll',
    description: 'Get monthly salary breakdown, normal worked hours, overtime hours, gross salary, deductions, and net salary for any billing cycle (26th of previous month to 25th of current month).',
    inputSchema: {
      type: 'object',
      properties: {
        tokenNo: {
          type: 'string',
          description: 'Employee token number (e.g. "8356")',
        },
        cycleId: {
          type: 'string',
          description: 'Billing cycle ID or "current" (default: "current")',
        },
      },
      required: ['tokenNo'],
    },
  },
  {
    name: 'get_employee_profile',
    description: 'Look up employee profile: full name, token number, department, designation, unit (Unit 1 / Unit 2), active status, and contact info.',
    inputSchema: {
      type: 'object',
      properties: {
        tokenNo: {
          type: 'string',
          description: 'Employee token number (e.g. "8356")',
        },
      },
      required: ['tokenNo'],
    },
  },
  {
    name: 'list_all_employees',
    description: 'List all factory workers and staff with their token numbers, designations, and departments.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'list_mpp_machines',
    description: 'List all MPP section production machines with their machine IDs, types, and plant unit numbers.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

// Execute MCP Tool directly against MongoDB
async function handleToolCall(name, args) {
  switch (name) {
    case 'get_worker_attendance': {
      const token = String(args.tokenNo || '').trim();
      const limit = Number(args.limit) || 15;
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
      const records = await Attendance.find({ isLate: true })
        .sort({ date: -1 })
        .limit(30)
        .lean();

      const formatted = records.map((r) => ({
        tokenNo: r.tokenNo,
        date: r.date ? new Date(r.date).toDateString() : 'N/A',
        punchIn: r.punchIn ? new Date(r.punchIn).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'N/A',
        lateMinutes: r.lateMinutes || 0,
        shift: r.shift,
        supervisorApproved: Boolean(r.supervisorApproved),
      }));

      return {
        totalLatePunches: formatted.length,
        latePunches: formatted,
      };
    }

    case 'get_machine_production_logs': {
      const query = {};
      if (args.operatorToken) query.operatorToken = String(args.operatorToken).trim();
      if (args.machineId) query.machineId = String(args.machineId).trim();
      if (args.status) query.status = String(args.status).trim();
      if (args.date) {
        const start = new Date(args.date);
        start.setHours(0, 0, 0, 0);
        const end = new Date(args.date);
        end.setHours(23, 59, 59, 999);
        query.date = { $gte: start, $lte: end };
      }

      const logs = await MachineLog.find(query)
        .sort({ createdAt: -1 })
        .limit(30)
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
      const token = String(args.tokenNo || '').trim();
      const records = await PayrollRecord.find({ tokenNo: token })
        .sort({ year: -1, month: -1 })
        .limit(6)
        .lean();

      if (records && records.length > 0) {
        return { tokenNo: token, salaryHistory: records };
      }
      return { message: `No payroll records on file for Token #${token}` };
    }

    case 'get_employee_profile': {
      const token = String(args.tokenNo || '').trim();
      const emp = await Employee.findOne({ tokenNo: token }).lean();
      if (!emp) return { error: `Employee Token #${token} not found` };
      return emp;
    }

    case 'list_all_employees': {
      const emps = await Employee.find({}).lean();
      return {
        totalCount: emps.length,
        employees: emps.map((e) => ({
          tokenNo: e.tokenNo,
          name: e.name,
          department: e.department,
          designation: e.designation,
          unit: e.unit,
          status: e.status,
          role: e.role,
        })),
      };
    }

    case 'list_mpp_machines': {
      return { totalMachines: MPP_MACHINES.length, machines: MPP_MACHINES };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// Active SSE sessions
const activeSessions = new Map();

// Helper to handle JSON-RPC messages
async function handleJsonRpc(body, session = null) {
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
          version: '1.0.0',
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
    status: 'running',
    transport: ['sse', 'streamable-http', 'json-rpc-post'],
    endpoints: {
      sse: 'https://mppems.vercel.app/api/mcp',
      messages: 'https://mppems.vercel.app/api/mcp/messages',
      direct: 'https://mppems.vercel.app/api/mcp',
    },
    toolsCount: TOOLS.length,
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
