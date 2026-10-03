#!/usr/bin/env node
/**
 * Keltron MPP EMS — Model Context Protocol (MCP) Server
 * 
 * Provides live tools for AI assistants (ChatGPT, Claude Desktop, Cursor, Antigravity) to:
 * - Query worker attendance & punch logs (Punch In, Punch Out, Overtime, Geofence status)
 * - Check late punches and pending supervisor approvals
 * - Retrieve machine production logs, parts, ratings, quantities, and quality inspection results
 * - Calculate salaries and billing cycle payroll
 * - Look up employee profiles and machine master data
 * 
 * Protocol: Model Context Protocol (MCP) JSON-RPC 2.0 over stdio
 */

const readline = require('readline');
const https = require('https');

const API_BASE = process.env.KELTRON_API_URL || 'https://mppems.vercel.app/api';

// Helper for HTTP requests
function apiRequest(endpoint, params = {}) {
  return new Promise((resolve, reject) => {
    let url = `${API_BASE}${endpoint}`;
    const query = new URLSearchParams(params).toString();
    if (query) url += `?${query}`;

    https.get(url, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(JSON.parse(data));
          } else {
            resolve({ error: `HTTP ${res.statusCode}: ${data}` });
          }
        } catch (e) {
          resolve({ error: 'Failed to parse JSON response', raw: data });
        }
      });
    }).on('error', (err) => {
      resolve({ error: err.message });
    });
  });
}

// Machine list master data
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
    description: 'Get directory list of all registered workers, supervisors, and admins with their token numbers, names, departments, and roles.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'list_mpp_machines',
    description: 'List all 12 production machines in Keltron MPP plant (Unit 1 & Unit 2) with IDs, machine types (Winding, Assembly, Zinc Spray, Sorting, Testing).',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

// Handle MCP tool execution
async function handleToolCall(name, args) {
  try {
    switch (name) {
      case 'get_worker_attendance': {
        const token = String(args.tokenNo || '').trim();
        const res = await apiRequest(`/attendance/employee/${token}`);
        if (Array.isArray(res)) {
          const limit = args.limit || 15;
          const records = res.slice(0, limit).map((r) => ({
            date: r.date ? new Date(r.date).toDateString() : 'N/A',
            shiftStart: r.shiftStartTime || 'N/A',
            punchIn: r.punchIn ? new Date(r.punchIn).toLocaleTimeString() : 'Not Punched In',
            punchOut: r.punchOut ? new Date(r.punchOut).toLocaleTimeString() : 'Not Punched Out',
            workingHours: `${r.totalHours || 0} hrs`,
            overtimeHours: `${r.overtimeHours || 0} hrs`,
            isLate: r.isLate ? `Yes (${r.lateMinutes || 0} mins late)` : 'On Time',
            status: r.status || 'Present',
            geofencePunch: r.punchInLocation?.isGeofencedAutoPunch ? 'Verified (500m Plant Geofence)' : 'Manual',
          }));
          return { tokenNo: token, recordCount: records.length, records };
        }
        return res;
      }

      case 'get_late_punches': {
        const res = await apiRequest('/attendance/pending-late');
        return res;
      }

      case 'get_machine_production_logs': {
        const params = {};
        if (args.operatorToken) params.operatorToken = args.operatorToken;
        if (args.machineId) params.machineId = args.machineId;
        if (args.date) params.date = args.date;
        if (args.status) params.status = args.status;
        const res = await apiRequest('/machine-logs', params);
        if (Array.isArray(res)) {
          const formatted = res.map((l) => ({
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
        return res;
      }

      case 'get_worker_salary_payroll': {
        const token = String(args.tokenNo || '').trim();
        const cycle = args.cycleId || 'current';
        const payroll = await apiRequest(`/payroll/calculate/${cycle}`);
        if (payroll && Array.isArray(payroll.employees)) {
          const emp = payroll.employees.find((e) => String(e.tokenNo) === token);
          if (emp) return { cycle, workerSalary: emp };
        }
        return { message: `No payroll record found for Token #${token} in cycle ${cycle}`, payrollData: payroll };
      }

      case 'get_employee_profile': {
        const token = String(args.tokenNo || '').trim();
        return await apiRequest(`/employees/${token}`);
      }

      case 'list_all_employees': {
        const res = await apiRequest('/employees');
        if (Array.isArray(res)) {
          return {
            totalCount: res.length,
            employees: res.map((e) => ({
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
        return res;
      }

      case 'list_mpp_machines': {
        return { totalMachines: MPP_MACHINES.length, machines: MPP_MACHINES };
      }

      default:
        return { error: `Unknown tool: ${name}` };
    }
  } catch (err) {
    return { error: err.message };
  }
}

// Process JSON-RPC request from stdin
async function processMessage(line) {
  if (!line || !line.trim()) return;
  let request;
  try {
    request = JSON.parse(line.trim());
  } catch (e) {
    return;
  }

  const { id, method, params } = request;

  if (method === 'initialize') {
    const response = {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: {
          name: 'keltron-mpp-ems-mcp',
          version: '1.0.0',
        },
      },
    };
    process.stdout.write(JSON.stringify(response) + '\n');
    return;
  }

  if (method === 'notifications/initialized') {
    return;
  }

  if (method === 'tools/list') {
    const response = {
      jsonrpc: '2.0',
      id,
      result: { tools: TOOLS },
    };
    process.stdout.write(JSON.stringify(response) + '\n');
    return;
  }

  if (method === 'tools/call') {
    const { name, arguments: args } = params || {};
    const result = await handleToolCall(name, args || {});
    const response = {
      jsonrpc: '2.0',
      id,
      result: {
        content: [
          {
            type: 'text',
            text: typeof result === 'string' ? result : JSON.stringify(result, null, 2),
          },
        ],
      },
    };
    process.stdout.write(JSON.stringify(response) + '\n');
    return;
  }

  // Fallback for unknown methods
  const response = {
    jsonrpc: '2.0',
    id,
    error: {
      code: -32601,
      message: `Method not found: ${method}`,
    },
  };
  process.stdout.write(JSON.stringify(response) + '\n');
}

// Start stdio interface
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: false,
});

rl.on('line', (line) => {
  processMessage(line).catch((err) => {
    console.error('Error handling line:', err);
  });
});

console.error('🚀 Keltron MPP EMS MCP Server running on stdio');
