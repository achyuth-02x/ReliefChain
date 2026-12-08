import { z } from 'zod';

/**
 * Transparent, configurable rule-based priority recommendation.
 * Every matched rule contributes points and a human-readable reason.
 * The output is a RECOMMENDATION; authorised personnel can override it
 * with a recorded reason. A low priority never means "no assistance".
 */

export const PRIORITIES = ['P1', 'P2', 'P3', 'P4'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const PRIORITY_LABELS: Record<Priority, string> = {
  P1: 'Immediate life-threatening emergency',
  P2: 'Urgent assistance required',
  P3: 'Essential assistance required',
  P4: 'Non-emergency assistance',
};

const ruleSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  field: z.enum(['medical_emergency', 'food_need', 'water_need', 'shelter_need', 'vulnerabilities', 'family_members', 'trapped_or_unsafe']),
  operator: z.enum(['equals', 'includes', 'gte']),
  value: z.union([z.string(), z.number(), z.boolean()]),
  points: z.number().int().min(0).max(200),
  forcePriority: z.enum(PRIORITIES).optional(),
  enabled: z.boolean().default(true),
});

export const priorityRulesSchema = z
  .object({
    version: z.number().int().default(1),
    thresholds: z.object({
      P1: z.number().int().min(1),
      P2: z.number().int().min(1),
      P3: z.number().int().min(1),
    }),
    rules: z.array(ruleSchema).min(1),
  })
  .refine((v) => v.thresholds.P1 > v.thresholds.P2 && v.thresholds.P2 > v.thresholds.P3, {
    message: 'Thresholds must satisfy P1 > P2 > P3.',
    path: ['thresholds'],
  });

export type PriorityRules = z.infer<typeof priorityRulesSchema>;
export type PriorityRule = z.infer<typeof ruleSchema>;

export const DEFAULT_PRIORITY_RULES: PriorityRules = {
  version: 1,
  thresholds: { P1: 70, P2: 40, P3: 18 },
  rules: [
    { id: 'medical_critical', label: 'Critical medical emergency', field: 'medical_emergency', operator: 'equals', value: 'critical', points: 100, forcePriority: 'P1', enabled: true },
    { id: 'trapped', label: 'Trapped or in immediate physical danger', field: 'trapped_or_unsafe', operator: 'equals', value: true, points: 100, forcePriority: 'P1', enabled: true },
    { id: 'medical_serious', label: 'Serious medical condition', field: 'medical_emergency', operator: 'equals', value: 'serious', points: 45, enabled: true },
    { id: 'medical_minor', label: 'Minor injury or illness', field: 'medical_emergency', operator: 'equals', value: 'minor', points: 12, enabled: true },
    { id: 'water_high', label: 'No safe drinking water', field: 'water_need', operator: 'equals', value: 'high', points: 22, enabled: true },
    { id: 'water_low', label: 'Limited drinking water', field: 'water_need', operator: 'equals', value: 'low', points: 7, enabled: true },
    { id: 'food_high', label: 'No food available', field: 'food_need', operator: 'equals', value: 'high', points: 18, enabled: true },
    { id: 'food_low', label: 'Limited food', field: 'food_need', operator: 'equals', value: 'low', points: 6, enabled: true },
    { id: 'shelter_urgent', label: 'No shelter / home destroyed', field: 'shelter_need', operator: 'equals', value: 'urgent', points: 22, enabled: true },
    { id: 'shelter_temporary', label: 'Needs temporary shelter', field: 'shelter_need', operator: 'equals', value: 'temporary', points: 8, enabled: true },
    { id: 'vuln_infant', label: 'Child under 5 in household', field: 'vulnerabilities', operator: 'includes', value: 'child_under_5', points: 12, enabled: true },
    { id: 'vuln_elderly', label: 'Elderly person (65+)', field: 'vulnerabilities', operator: 'includes', value: 'elderly', points: 12, enabled: true },
    { id: 'vuln_pregnant', label: 'Pregnant woman', field: 'vulnerabilities', operator: 'includes', value: 'pregnant', points: 15, enabled: true },
    { id: 'vuln_disability', label: 'Person with disability', field: 'vulnerabilities', operator: 'includes', value: 'disability', points: 12, enabled: true },
    { id: 'vuln_chronic', label: 'Chronic illness needing medication', field: 'vulnerabilities', operator: 'includes', value: 'chronic_illness', points: 10, enabled: true },
    { id: 'large_family', label: 'Large household (6 or more people)', field: 'family_members', operator: 'gte', value: 6, points: 8, enabled: true },
  ],
};

export const VULNERABILITIES = ['child_under_5', 'elderly', 'pregnant', 'disability', 'chronic_illness', 'single_parent', 'other'] as const;

export interface PriorityInput {
  medical_emergency: 'none' | 'minor' | 'serious' | 'critical';
  food_need: 'none' | 'low' | 'high';
  water_need: 'none' | 'low' | 'high';
  shelter_need: 'none' | 'temporary' | 'urgent';
  vulnerabilities: string[];
  family_members: number;
  trapped_or_unsafe: boolean;
}

export interface PriorityReason {
  ruleId: string;
  label: string;
  points: number;
  forcesPriority?: Priority;
}

export interface PriorityResult {
  priority: Priority;
  score: number;
  reasons: PriorityReason[];
  explanation: string;
}

function matches(rule: PriorityRule, input: PriorityInput): boolean {
  const actual = input[rule.field];
  switch (rule.operator) {
    case 'equals':
      return actual === rule.value;
    case 'includes':
      return Array.isArray(actual) && actual.includes(String(rule.value));
    case 'gte':
      return typeof actual === 'number' && actual >= Number(rule.value);
    default:
      return false;
  }
}

const rank = (p: Priority) => PRIORITIES.indexOf(p); // 0 = most urgent

export function evaluatePriority(input: PriorityInput, rules: PriorityRules = DEFAULT_PRIORITY_RULES): PriorityResult {
  const reasons: PriorityReason[] = [];
  let score = 0;
  let forced: Priority | undefined;

  for (const rule of rules.rules) {
    if (!rule.enabled || !matches(rule, input)) continue;
    score += rule.points;
    reasons.push({ ruleId: rule.id, label: rule.label, points: rule.points, forcesPriority: rule.forcePriority });
    if (rule.forcePriority && (!forced || rank(rule.forcePriority) < rank(forced))) forced = rule.forcePriority;
  }

  const { P1, P2, P3 } = rules.thresholds;
  let byScore: Priority = score >= P1 ? 'P1' : score >= P2 ? 'P2' : score >= P3 ? 'P3' : 'P4';
  const priority = forced && rank(forced) < rank(byScore) ? forced : byScore;

  const explanation =
    reasons.length === 0
      ? `No urgency factors recorded (score 0), so ${priority}: ${PRIORITY_LABELS[priority]}. The household still receives assistance.`
      : forced && priority === forced && rank(forced) < rank(byScore)
        ? `${priority} because "${reasons.find((r) => r.forcesPriority === forced)!.label}" always requires ${forced}. Total score ${score}.`
        : `Score ${score} from ${reasons.length} factor${reasons.length > 1 ? 's' : ''} → ${priority} (thresholds: P1 ≥ ${P1}, P2 ≥ ${P2}, P3 ≥ ${P3}).`;

  return { priority, score, reasons, explanation };
}
