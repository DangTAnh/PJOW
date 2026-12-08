import type { MutabilityZone, StateDiffOp, StateDiffPatch, VerdictLane } from '@pjow/protocol';
import { StateDiffPatchSchema } from '@pjow/protocol';

export interface Stage0RouteDecision {
  lane: VerdictLane;
  intentKind:
    | 'LOOK_AROUND'
    | 'CHECK_INVENTORY'
    | 'MOVE_DIRECTION'
    | 'LOCAL_CHAT'
    | 'WHISPER_SUBGROUP'
    | 'NPC_SOCIAL'
    | 'CREATIVE_OR_COMBAT';
  requiresOnDemandReasoning: boolean;
  absorbedAtZeroCost: boolean;
  latencyMs: number;
}

const LANE_A_LOOK_PATTERN =
  /^(?:look(?:\s+around)?|observe|survey|inspect\s+(?:the\s+)?room|check\s+surroundings|nhìn\s+quanh|quan\s+sát\s+phòng|xem\s+xung\s+quanh)\b/i;

const LANE_A_INVENTORY_PATTERN =
  /^(?:inventory|check\s+(?:my\s+)?(?:bag|pack|pockets?|gear|belongings|items?)|what\s+am\s+i\s+carrying|xem\s+(?:túi\s+đồ|hành\s+trang|đồ\s+đạc))\b/i;

const LANE_A_MOVE_PATTERN =
  /^(?:go|walk|head|step|move|enter|leave|exit)\s+(?:north|south|east|west|inside|outside|upstairs|downstairs|to\s+the\s+(?:bar|hearth|door|pier|taproom|guildhall))|^(?:đi|bước|tiến|rời)\s+(?:về\s+phía\s+|ra\s+|vào\s+)?(?:bắc|nam|đông|tây|quán|sảnh|bến|cửa|quầy)/i;

const WHISPER_PATTERN =
  /\b(?:whisper|murmur\s+quietly\s+to|lean\s+close\s+and\s+whisper|in\s+(?:his|her|their)\s+ear)\b|thì\s+thầm|ghé\s+sát\s+tai/i;

const LANE_B_SOCIAL_PATTERN =
  /\b(?:ask|talk\s+to|speak\s+(?:with|to)|greet|negotiate|bargain|bribe|question|inquire|listen\s+to|order\s+(?:ale|a\s+drink))\b|hỏi|nói\s+chuyện|trò\s+chuyện|thương\s+lượng|chào\s+hỏi|nghe\s+ngóng/i;

const LANE_C_COMBAT_OR_PHYSICS_PATTERN =
  /\b(?:attack|stab|slash|strike|shoot|kick|burn|ignite|fire|poison|venom|necromanc|reanimate|corpse|mana|channel|thrust|vault|jump|climb|leap|steal|pickpocket|break|smash|kill|assassin|slit|hex|curse|cast|explode|nuclear|quantum|fission)\b|tấn\s+công|đâm|chém|đốt|lửa|độc|tử\s+linh|xác\s+chết|mana|phản\s+lực|bật\s+vọt|nhảy|ám\s+sát|giết|đá\s+văng|phân\s+hạch|lượng\s+tử/i;

const NOVEL_PHYSICS_PATTERN =
  /\b(?:mana\s+(?:particle|thrust|jet|pressure|gradient)|downward\s+thrust|vault\s+jump|alchemical\s+dust|combine\s+.*with\s+mana|quantum|fission|1-of-1|axiom\s+exception)\b|hạt\s+mana|phản\s+lực|xả\s+bung|cộng\s+hưởng\s+lượng\s+tử|phân\s+hạch/i;

/**
 * Stage-0 Hidden Router (Spec 03 §6.2, Spec 04 §1 M1, EVAL-10).
 * Deterministically routes natural-language chat (<2ms, $0) without requiring slash commands.
 */
export class Stage0HiddenRouter {
  route(rawText: string, hasExplicitWhisperTargets = false): Stage0RouteDecision {
    const start = performance.now();
    const trimmed = rawText.trim();

    if (hasExplicitWhisperTargets || WHISPER_PATTERN.test(trimmed)) {
      return {
        lane: 'LANE_A_DETERMINISTIC',
        intentKind: 'WHISPER_SUBGROUP',
        requiresOnDemandReasoning: false,
        absorbedAtZeroCost: true,
        latencyMs: Math.max(0.1, Number((performance.now() - start).toFixed(2))),
      };
    }

    if (LANE_C_COMBAT_OR_PHYSICS_PATTERN.test(trimmed)) {
      return {
        lane: 'LANE_C_NEURO_SYMBOLIC',
        intentKind: 'CREATIVE_OR_COMBAT',
        requiresOnDemandReasoning: NOVEL_PHYSICS_PATTERN.test(trimmed),
        absorbedAtZeroCost: false,
        latencyMs: Math.max(0.1, Number((performance.now() - start).toFixed(2))),
      };
    }

    if (LANE_A_LOOK_PATTERN.test(trimmed)) {
      return {
        lane: 'LANE_A_DETERMINISTIC',
        intentKind: 'LOOK_AROUND',
        requiresOnDemandReasoning: false,
        absorbedAtZeroCost: true,
        latencyMs: Math.max(0.1, Number((performance.now() - start).toFixed(2))),
      };
    }

    if (LANE_A_INVENTORY_PATTERN.test(trimmed)) {
      return {
        lane: 'LANE_A_DETERMINISTIC',
        intentKind: 'CHECK_INVENTORY',
        requiresOnDemandReasoning: false,
        absorbedAtZeroCost: true,
        latencyMs: Math.max(0.1, Number((performance.now() - start).toFixed(2))),
      };
    }

    if (LANE_A_MOVE_PATTERN.test(trimmed)) {
      return {
        lane: 'LANE_A_DETERMINISTIC',
        intentKind: 'MOVE_DIRECTION',
        requiresOnDemandReasoning: false,
        absorbedAtZeroCost: true,
        latencyMs: Math.max(0.1, Number((performance.now() - start).toFixed(2))),
      };
    }

    if (LANE_B_SOCIAL_PATTERN.test(trimmed)) {
      return {
        lane: 'LANE_B_SOCIAL',
        intentKind: 'NPC_SOCIAL',
        requiresOnDemandReasoning: false,
        absorbedAtZeroCost: false,
        latencyMs: Math.max(0.1, Number((performance.now() - start).toFixed(2))),
      };
    }

    if (trimmed.startsWith('"') || trimmed.startsWith("'") || /^(?:say|tell|nod|sigh)\b/i.test(trimmed)) {
      return {
        lane: 'LANE_A_DETERMINISTIC',
        intentKind: 'LOCAL_CHAT',
        requiresOnDemandReasoning: false,
        absorbedAtZeroCost: true,
        latencyMs: Math.max(0.1, Number((performance.now() - start).toFixed(2))),
      };
    }

    return {
      lane: 'LANE_C_NEURO_SYMBOLIC',
      intentKind: 'CREATIVE_OR_COMBAT',
      requiresOnDemandReasoning: false,
      absorbedAtZeroCost: false,
      latencyMs: Math.max(0.1, Number((performance.now() - start).toFixed(2))),
    };
  }
}

export interface PatchValidationContext {
  expectedRoomEpoch: number;
  mutabilityZone: MutabilityZone;
  pvpOptInPlayerIds?: ReadonlySet<string>;
}

export interface PatchValidationResult {
  valid: boolean;
  sanitizedPatch?: StateDiffPatch;
  violations: string[];
}

/**
 * Typed `StateDiffPatch` Whitelist Validator & Conservation Firewall (Spec 03 §3.3, EVAL-01).
 *
 * Enforces:
 * 1. Strict 18-op canonical `StateDiffOp` Zod whitelist (zero unknown / `MINT_CURRENCY` / `GRANT_ITEM` ops).
 * 2. Room epoch match (`expectedRoomEpoch`).
 * 3. `LANE_B_SOCIAL` hard lock: ONLY `MODIFY_NPC_RELATION` allowed, deltas clamped to `[-5, +5]`.
 * 4. `CORE_HUB` protection: blocks structural destruction (`DAMAGE_PROP` DESTROYED) and non-consensual PvP damage.
 */
export function validateStateDiffPatch(
  rawPatch: unknown,
  ctx: PatchValidationContext,
): PatchValidationResult {
  const parsed = StateDiffPatchSchema.safeParse(rawPatch);
  if (!parsed.success) {
    return {
      valid: false,
      violations: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    };
  }

  const patch = parsed.data;
  const violations: string[] = [];

  if (patch.expectedRoomEpoch !== ctx.expectedRoomEpoch) {
    violations.push(
      `Room epoch mismatch: patch expected ${patch.expectedRoomEpoch}, current is ${ctx.expectedRoomEpoch}`,
    );
  }

  const sanitizedOps: StateDiffOp[] = [];
  for (const op of patch.ops) {
    if (patch.lane === 'LANE_B_SOCIAL') {
      if (op.op !== 'MODIFY_NPC_RELATION') {
        violations.push(`LANE_B_SOCIAL strictly forbids opcode ${op.op}`);
        continue;
      }
      sanitizedOps.push({
        ...op,
        deltaTrust: op.deltaTrust !== undefined ? clamp(op.deltaTrust, -5, 5) : undefined,
        deltaFear: op.deltaFear !== undefined ? clamp(op.deltaFear, -5, 5) : undefined,
        deltaRespect: op.deltaRespect !== undefined ? clamp(op.deltaRespect, -5, 5) : undefined,
      });
      continue;
    }

    if (ctx.mutabilityZone === 'CORE_HUB') {
      if (op.op === 'DAMAGE_PROP' && op.severity === 'DESTROYED') {
        violations.push(`CORE_HUB forbids permanent prop destruction (${op.propId})`);
        continue;
      }
      if (
        op.op === 'MODIFY_BODY_INTEGRITY' &&
        op.delta < 0 &&
        ctx.pvpOptInPlayerIds &&
        !ctx.pvpOptInPlayerIds.has(op.entityId) &&
        op.entityId.startsWith('plr_')
      ) {
        violations.push(`CORE_HUB forbids non-consensual PvP damage against ${op.entityId}`);
        continue;
      }
    }

    sanitizedOps.push(op);
  }

  if (violations.length > 0) {
    return { valid: false, violations };
  }

  return {
    valid: true,
    sanitizedPatch: {
      ...patch,
      ops: sanitizedOps,
    },
    violations: [],
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
