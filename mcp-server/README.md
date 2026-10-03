# Keltron MPP EMS — MCP Server & ChatGPT Integration Guide

ഈ ഗൈഡ് ഉപയോഗിച്ച് **ChatGPT**, **Claude Desktop**, **Cursor**, അല്ലെങ്കിൽ **Antigravity** എന്നിവയിലേക്ക് Keltron MPP EMS സിസ്റ്റം കണക്റ്റ് ചെയ്യാം.

കണക്റ്റ് ചെയ്തുകഴിഞ്ഞാൽ ചാറ്റ് ജിപിടിയോട് ചോദിച്ചാൽ:
- ഏത് വർക്കറുടെയും പഞ്ചിംഗ് ഹിസ്റ്ററി (Punch-In, Punch-Out, Working Hours, Overtime)
- ആരാണ് ലേറ്റ് ആയി പഞ്ച് ചെയ്തത് (Late Minutes, Approval Status)
- ഏതൊക്കെ മെഷീനുകളിലാണ് പ്രൊഡക്ഷൻ നടന്നത് (Part No, Rating, Work Order, Route Card, Quantity)
- പ്രൊഡക്ഷന്റെ ക്വാളിറ്റി സ്റ്റാറ്റസ് (Approved, Rejected, Needs Correction, Remarks)
- വർക്കറുടെ സാലറിയും ഓവർടൈം പേയും
എല്ലാം ലൈവായി ചാറ്റിൽ ലഭ്യമാകും!

---

## ഓപ്ഷൻ 1: ChatGPT-യിൽ കണക്റ്റ് ചെയ്യുന്ന വിധം (ഏറ്റവും എളുപ്പമുള്ള വഴി)

ChatGPT Plus / Team / Enterprise അക്കൗണ്ട് ഉള്ളവർക്ക് **Custom GPT Action** വഴി 2 മിനിറ്റിനുള്ളിൽ ഇത് സെറ്റ് ചെയ്യാം:

### സ്റ്റെപ്പുകൾ:
1. ബ്രൗസറിൽ [chatgpt.com](https://chatgpt.com)-ൽ ലോഗിൻ ചെയ്യുക.
2. ഇടത് വശത്തെ മെനുവിൽ നിന്ന് **Explore GPTs** ക്ലിക്ക് ചെയ്യുക.
3. മുകളിൽ വലതുവശത്തുള്ള **+ Create** ബട്ടൺ അമർത്തുക.
4. **Configure** ടാബിലേക്ക് മാറുക:
   - **Name**: `Keltron MPP EMS Assistant`
   - **Description**: `Keltron Component Complex Limited - Factory Attendance, Machine Logs, Quality & Payroll Assistant`
   - **Instructions**:
     ```text
     You are the official AI Assistant for Keltron Component Complex Limited (MPP Section), Mangattuparamba, Kannur.
     You have real-time access to the Keltron EMS API through actions.
     You can answer questions about:
     1. Worker attendance, punch-in, punch-out, shift timings, overtime, and plant geofence verification.
     2. Late punch-ins and pending supervisor approvals.
     3. Machine production log book entries, part numbers, ratings (e.g. 10uF 400V), work order numbers, route card numbers, produced quantities, and quality inspection statuses.
     4. Worker salary, overtime hours, deductions, and payroll calculations.
     5. Plant machine lists and employee profiles.
     Always format responses clearly with markdown tables when listing multiple records.
     Respond in Malayalam or English based on the user's language.
     ```
5. താഴേക്ക് സ്ക്രോൾ ചെയ്ത് **Actions** എന്നതിൽ **Create new action** ക്ലിക്ക് ചെയ്യുക.
6. **Schema** എന്ന ബോക്സിൽ ഈ പ്രൊജക്റ്റിലെ [`mcp-server/openapi-chatgpt.json`](./openapi-chatgpt.json)-ലെ കോഡ് കോപ്പി ചെയ്ത് പേസ്റ്റ് ചെയ്യുക.
7. മുകളിൽ വലതുവശത്തുള്ള **Save / Create** ക്ലിക്ക് ചെയ്യുക (Only me അല്ലെങ്കിൽ Anyone with a link സെലക്ട് ചെയ്യാം).

🎉 **കഴിഞ്ഞു!** ഇനി നിങ്ങളുടെ ChatGPT-യോട് ചോദിക്കാം:
- *"ടോക്കൺ 8356-ന്റെ ഈ മാസത്തെ പഞ്ചിംഗ് ഹിസ്റ്ററി കാണിക്കൂ"*
- *"മെഷീൻ 700-ൽ ഇന്ന് എന്തൊക്കെ പ്രൊഡക്ഷൻ നടന്നു? ക്വാളിറ്റി അപ്രൂവ് ചെയ്തോ?"*
- *"ഇന്ന് ആരെങ്കിലും ലേറ്റ് ആയി പഞ്ച് ചെയ്തിട്ടുണ്ടോ?"*
- *"ടോക്കൺ 8356-ന്റെ കഴിഞ്ഞ ഷിഫ്റ്റിലെ ലോഗ് ഡീറ്റെയിൽസ് എന്തൊക്കെയാണ്?"*

---

## ഓപ്ഷൻ 2: Claude Desktop / Cursor / Antigravity (Local MCP Server)

Claude Desktop അല്ലെങ്കിൽ Cursor ഉപയോഗിക്കുന്നവർക്ക് ലോക്കൽ MCP Server ആയി റൺ ചെയ്യാം:

### 1. Claude Desktop Configuration:
`%APPDATA%\Claude\claude_desktop_config.json` തുറന്ന് താഴെ പറയുന്ന കോൺഫിഗറേഷൻ ചേർക്കുക:

```json
{
  "mcpServers": {
    "keltron-ems": {
      "command": "node",
      "args": ["d:/antigravity/ems/mcp-server/index.js"],
      "env": {
        "KELTRON_API_URL": "https://mppems.vercel.app/api"
      }
    }
  }
}
```

Claude Desktop റീസ്റ്റാർട്ട് ചെയ്താൽ താഴെ പറയുന്ന 7 ടൂളുകൾ തനിയെ ലഭ്യമാകും:
1. `get_worker_attendance`: തത്സമയ പഞ്ച് ഹിസ്റ്ററി.
2. `get_late_punches`: ലേറ്റ് പഞ്ച് ലിസ്റ്റ്.
3. `get_machine_production_logs`: മെഷീൻ, പാർട്ട് നമ്പർ, റേറ്റിംഗ്, ക്വാണ്ടിറ്റി, ക്വാളിറ്റി സ്റ്റാറ്റസ്.
4. `get_worker_salary_payroll`: സാലറിയും ഒ.ടിയും.
5. `get_employee_profile`: വർക്കറുടെ പ്രൊഫൈൽ.
6. `list_all_employees`: എല്ലാ വർക്കർമാരുടെയും ലിസ്റ്റ്.
7. `list_mpp_machines`: 12 MPP മെഷീനുകളുടെ ലിസ്റ്റ്.

---

## ലഭ്യമായ വിവരങ്ങൾ (Data Available in AI):
- **പഞ്ചിംഗ്:** Punch In ടൈം, Punch Out ടൈം, വർക്ക് ചെയ്ത മണിക്കൂറുകൾ (7.5 hrs), ഓവർടൈം (OT), ലേറ്റ് ആയോ (Late Minutes), 500m ജിയോഫെൻസ് വെരിഫിക്കേഷൻ.
- **മെഷീൻ ക്വാളിറ്റി ലോഗ്:** ഓപ്പറേറ്റർ ടോക്കൺ, മെഷീൻ ID (700, 705, 710...), പാർട്ട് നമ്പർ (P.No.), റേറ്റിംഗ് (Rating), വർക്ക് ഓർഡർ (W.O. No.), റൂട്ട് കാർഡ് (R.C. No.), നിർമ്മിച്ച ക്വാണ്ടിറ്റി, ക്വാളിറ്റി സ്റ്റാറ്റസ് (Approved / Rejected / Needs Correction), സൂപ്പർവൈസറുടെ റിമാർക്സ്.
- **സാലറി:** ബില്ലിംഗ് സൈക്കിൾ (26-ാം തീയതി മുതൽ 25-ാം തീയതി വരെ), വർക്കിംഗ് അവേഴ്സ്, ഒ.ടി അവേഴ്സ്, ഗ്രോസ് സാലറി, നെറ്റ് സാലറി.
