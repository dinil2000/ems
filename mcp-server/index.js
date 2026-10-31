#!/usr/bin/env node
/**
 * Keltron MPP EMS — Model Context Protocol (MCP) Server
 * 
 * Provides live tools for AI assistants (ChatGPT, Claude Desktop, Cursor, Antigravity) to:
 * - Query complete 360° employee dossier (profile, qualifications, daily rate, shift allocation, live attendance, payslip, machine logs)
 * - Search employees by any criteria (qualification, machine, status, unit, type)
 * - Live factory floor attendance roster & late punch tracking
 * - Retrieve machine production logs, parts, ratings, quantities, and quality inspection results
 * - Generate official Keltron MPP EMS monthly salary slip & deductions
 * - Inspect shift rosters, machine allocations, and preventive maintenance alerts
 * - Universal dynamic MongoDB query tool for unrestricted data access
 * 
 * Protocol: Model Context Protocol (MCP) JSON-RPC 2.0 over stdio & HTTP SSE
 */

const readline = require('readline');
const https = require('https');
const http = require('http');

const API_BASE = process.env.KELTRON_API_URL || 'https://mppems.vercel.app/api';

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

// Helper: send tool execution to the backend MCP route
function executeRemoteMcpTool(name, args = {}) {
  return new Promise((resolve) => {
    const postData = JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name, arguments: args },
    });

    const parsed = new URL(`${API_BASE}/mcp`);
    const options = {
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path: parsed.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
      },
    };

    const protocol = parsed.protocol === 'https:' ? https : http;
    const req = protocol.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const parsedRes = JSON.parse(data);
          if (parsedRes.result && parsedRes.result.content && parsedRes.result.content[0]) {
            try {
              resolve(JSON.parse(parsedRes.result.content[0].text));
            } catch (e) {
              resolve(parsedRes.result.content[0].text);
            }
          } else if (parsedRes.result) {
            resolve(parsedRes.result);
          } else if (parsedRes.error) {
            resolve({ error: parsedRes.error.message || parsedRes.error });
          } else {
            resolve(parsedRes);
          }
        } catch (e) {
          resolve({ error: 'Failed to parse MCP response', raw: data });
        }
      });
    });

    req.on('error', (err) => {
      resolve({ error: err.message });
    });

    req.write(postData);
    req.end();
  });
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
          version: '2.0.0',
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
    const result = await executeRemoteMcpTool(name, args || {});
    const response = {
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
    process.stdout.write(JSON.stringify(response) + '\n');
  }
}

// Read lines from stdin
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: false,
});

rl.on('line', (line) => {
  processMessage(line).catch((err) => {
    console.error('Fatal error in processMessage:', err);
  });
});

console.error('🚀 Keltron MPP EMS MCP Server running on stdio (v2.0.0)');
