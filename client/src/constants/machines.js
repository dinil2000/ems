// ========================================================================
// Canonical Machine Master Data for Keltron Component Complex Limited
// Manufacturing Section (MPP) - Production Centre I
// ========================================================================

export const MPP_MACHINES = [
  { id: '700', name: 'Winding Machine #700', unit: 'Unit 2', category: 'Winding', cat: 'Winding', type: 'Winding' },
  { id: '705', name: 'Winding Machine #705', unit: 'Unit 2', category: 'Winding', cat: 'Winding', type: 'Winding' },
  { id: '701', name: 'Winding Machine #701', unit: 'Unit 2', category: 'Winding', cat: 'Winding', type: 'Winding' },
  { id: '710', name: 'Testing Machine #710', unit: 'Unit 2', category: 'Testing', cat: 'Testing', type: 'Testing' },
  { id: '711', name: 'Testing Machine #711', unit: 'Unit 2', category: 'Testing', cat: 'Testing', type: 'Testing' },
  { id: '765(1)', name: 'Metalizing Machine #765(1)', unit: 'Unit 2', category: 'Metalizing', cat: 'Metalizing', type: 'Metalizing' },
  { id: '765(2)', name: 'Metalizing Machine #765(2)', unit: 'Unit 2', category: 'Metalizing', cat: 'Metalizing', type: 'Metalizing' },
  { id: '766', name: 'Metalizing Machine #766', unit: 'Unit 2', category: 'Metalizing', cat: 'Metalizing', type: 'Metalizing' },
  { id: '0450', name: 'Winding Machine #0450', unit: 'Unit 1', category: 'Winding', cat: 'Winding', type: 'Winding' },
  { id: '0460', name: 'Winding Machine #0460', unit: 'Unit 1', category: 'Winding', cat: 'Winding', type: 'Winding' },
  { id: '0470', name: 'Metalizing Machine #0470', unit: 'Unit 1', category: 'Metalizing', cat: 'Metalizing', type: 'Metalizing' },
  { id: '0480', name: 'Testing Machine #0480', unit: 'Unit 1', category: 'Testing', cat: 'Testing', type: 'Testing' },
];

// Grouped/Composite expertise list for employee profile tagging
export const EMPLOYEE_MACHINE_OPTIONS = [
  { id: '700,705', name: 'Winding 700/705', unit: 'Unit 2', category: 'Winding', cat: 'Winding', type: 'Winding' },
  { id: '701', name: 'Winding 701', unit: 'Unit 2', category: 'Winding', cat: 'Winding', type: 'Winding' },
  { id: '710', name: 'Testing 710', unit: 'Unit 2', category: 'Testing', cat: 'Testing', type: 'Testing' },
  { id: '711', name: 'Testing 711', unit: 'Unit 2', category: 'Testing', cat: 'Testing', type: 'Testing' },
  { id: '765(1)', name: 'Metalizing 765(1)', unit: 'Unit 2', category: 'Metalizing', cat: 'Metalizing', type: 'Metalizing' },
  { id: '765(2)', name: 'Metalizing 765(2)', unit: 'Unit 2', category: 'Metalizing', cat: 'Metalizing', type: 'Metalizing' },
  { id: '766', name: 'Metalizing 766', unit: 'Unit 2', category: 'Metalizing', cat: 'Metalizing', type: 'Metalizing' },
  { id: '0450', name: 'Winding 0450', unit: 'Unit 1', category: 'Winding', cat: 'Winding', type: 'Winding' },
  { id: '0460', name: 'Winding 0460', unit: 'Unit 1', category: 'Winding', cat: 'Winding', type: 'Winding' },
  { id: '0480', name: 'Testing 0480', unit: 'Unit 1', category: 'Testing', cat: 'Testing', type: 'Testing' },
  { id: '0470', name: 'Metalizing 0470', unit: 'Unit 1', category: 'Metalizing', cat: 'Metalizing', type: 'Metalizing' },
];

export const getMachineById = (id) => {
  if (!id) return null;
  return MPP_MACHINES.find(m => m.id === id) || EMPLOYEE_MACHINE_OPTIONS.find(m => m.id === id) || null;
};

export const getMachinesByUnit = (unit) => {
  return MPP_MACHINES.filter(m => m.unit === unit);
};
