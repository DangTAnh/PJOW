import type {
  ChronicleRepository,
  ClaimUniqueResult,
  ClockPort,
  UniqueRepository,
  WorldUniqueRecord,
} from '@pjow/shared-contracts';

const MS_PER_DAY = 86_400_000;
const DORMANCY_WARNING_LEAD_DAYS = 7;
/** Default L0 World Root UUID matching PostgreSQL `world_nodes(id)` FK constraint. */
export const DEFAULT_SYSTEM_CHRONICLE_NODE_ID = '00000000-0000-4000-8000-000000000000';

export interface DormancySweepReport {
  readonly scannedCount: number;
  readonly untouchedIds: string[];
  readonly warnedToGraceIds: string[];
  readonly reclaimedToSeedingIds: string[];
}

/**
 * Manages 1-of-1 World-Unique Ownership & Dormancy Safety Valve (D11):
 * - Permanent / long-term ownership for Worldbuilding + PvE + Faction Politics.
 * - ZERO short-term forced decay, ZERO forced PvP map beacons!
 * - Only a generous 30–60 day zero-login Dormancy Safety Valve:
 *     - `< dormancyDays - 7`: untouched
 *     - `dormancyDays - 7 .. dormancyDays`: ATTUNED -> DORMANT_GRACE + polite diegetic chronicle notice
 *     - `>= dormancyDays`: -> RECLAIMED_SEEDING (owner_player_id = null, Former Bearer logged forever)
 */
export class UniqueLifecycleManager {
  private readonly systemChronicleNodeId: string;

  constructor(
    private readonly deps: {
      readonly uniqueRepo: UniqueRepository;
      readonly chronicleRepo?: ChronicleRepository;
      readonly clock: ClockPort;
      readonly systemChronicleNodeId?: string;
    },
  ) {
    this.systemChronicleNodeId = deps.systemChronicleNodeId ?? DEFAULT_SYSTEM_CHRONICLE_NODE_ID;
  }

  /** Atomic CAS claim preventing race-condition duplication across concurrent players. */
  async claimAtRoom(params: {
    readonly uniqueId: string;
    readonly roomId: string;
    readonly playerId: string;
    readonly expectedVersion: number;
    readonly chronicleNote?: string;
  }): Promise<ClaimUniqueResult> {
    return this.deps.uniqueRepo.claimManifestedUnique({
      uniqueId: params.uniqueId,
      roomId: params.roomId,
      winnerPlayerId: params.playerId,
      expectedVersion: params.expectedVersion,
      chronicleNote:
        params.chronicleNote ??
        `Player ${params.playerId} attuned to 1-of-1 unique ${params.uniqueId} at ${params.roomId}.`,
    });
  }

  /** Resets dormancy clock when the bearer logs in and performs a real action. */
  async touchBearerActivity(uniqueId: string): Promise<WorldUniqueRecord | null> {
    const existing = await this.deps.uniqueRepo.getById(uniqueId);
    if (!existing || !existing.ownerPlayerId) return null;
    if (existing.state !== 'ATTUNED' && existing.state !== 'DORMANT_GRACE') return existing;

    return this.deps.uniqueRepo.updateStateCas({
      uniqueId: existing.uniqueId,
      expectedVersion: existing.version,
      nextState: 'ATTUNED',
      ownerPlayerId: existing.ownerPlayerId,
      manifestedNodeId: null,
      eventType: existing.state === 'DORMANT_GRACE' ? 'GRACE_RENEWED' : 'ACTIVITY_TOUCHED',
      chronicleNote: 'Bearer activity renewed attunement; dormancy timer reset.',
    });
  }

  /** Voluntary faction succession / abdication transfer ritual (D11). */
  async transferVoluntarily(params: {
    readonly uniqueId: string;
    readonly fromPlayerId: string;
    readonly toPlayerId: string;
    readonly ritualNote: string;
  }): Promise<WorldUniqueRecord | null> {
    const existing = await this.deps.uniqueRepo.getById(params.uniqueId);
    if (
      !existing ||
      existing.ownerPlayerId !== params.fromPlayerId ||
      (existing.state !== 'ATTUNED' && existing.state !== 'DORMANT_GRACE')
    ) {
      return null;
    }

    const receiverAlreadyOwns = await this.deps.uniqueRepo.getActiveByOwner(params.toPlayerId);
    if (receiverAlreadyOwns) {
      return null;
    }

    return this.deps.uniqueRepo.updateStateCas({
      uniqueId: existing.uniqueId,
      expectedVersion: existing.version,
      nextState: 'ATTUNED',
      ownerPlayerId: params.toPlayerId,
      manifestedNodeId: null,
      eventType: 'VOLUNTARY_TRANSFER',
      chronicleNote: params.ritualNote,
    });
  }

  /**
   * Zero-LLM background Chronicle Tick sweep enforcing ONLY the 30–60 day zero-login
   * Dormancy Safety Valve (D11).
   */
  async runDormancySweep(): Promise<DormancySweepReport> {
    const now = this.deps.clock.now();
    const nowIso = now.toISOString();
    const nowMs = now.getTime();

    const candidates = await this.deps.uniqueRepo.listDormancyCandidates(nowIso);
    const untouchedIds: string[] = [];
    const warnedToGraceIds: string[] = [];
    const reclaimedToSeedingIds: string[] = [];

    for (const unique of candidates) {
      if (unique.state !== 'ATTUNED' && unique.state !== 'DORMANT_GRACE') {
        continue;
      }

      const lastActiveMs = new Date(unique.lastActiveAt).getTime();
      const daysInactive = (nowMs - lastActiveMs) / MS_PER_DAY;
      const warnThreshold = unique.dormancyDays - DORMANCY_WARNING_LEAD_DAYS;

      if (daysInactive >= unique.dormancyDays) {
        const formerOwner = unique.ownerPlayerId;
        const updated = await this.deps.uniqueRepo.updateStateCas({
          uniqueId: unique.uniqueId,
          expectedVersion: unique.version,
          nextState: 'RECLAIMED_SEEDING',
          ownerPlayerId: null,
          manifestedNodeId: null,
          eventType: 'DORMANT_RECLAIMED',
          chronicleNote: `Reclaimed after ${Math.floor(daysInactive)} days of zero login; ${formerOwner ?? 'unknown'} engraved permanently as Former Bearer.`,
        });
        if (updated) {
          reclaimedToSeedingIds.push(unique.uniqueId);
          if (formerOwner && this.deps.chronicleRepo) {
            await this.deps.chronicleRepo.appendChronicleEntry({
              playerId: formerOwner,
              roomId: this.systemChronicleNodeId,
              roomSeq: 0,
              entryKind: 'SYSTEM_CHRONICLE',
              publicNarrationId: null,
              privateProseText: `Sau quãng thời gian dài vắng bóng, ấn ký "${unique.name}" đã rời khỏi huyết mạch ngươi để quay về thế giới. Danh hiệu Cựu Chủ Nhân của ngươi vẫn khắc vĩnh viễn vào biên niên sử.`,
              playerInputEcho: null,
              createdAt: nowIso,
            });
          }
        }
      } else if (daysInactive >= warnThreshold && unique.state === 'ATTUNED') {
        const updated = await this.deps.uniqueRepo.updateStateCas({
          uniqueId: unique.uniqueId,
          expectedVersion: unique.version,
          nextState: 'DORMANT_GRACE',
          ownerPlayerId: unique.ownerPlayerId,
          manifestedNodeId: null,
          eventType: 'DORMANT_WARNING_ISSUED',
          chronicleNote: `Issued 7-day dormancy grace warning at ${Math.floor(daysInactive)} inactive days.`,
        });
        if (updated) {
          warnedToGraceIds.push(unique.uniqueId);
          if (unique.ownerPlayerId && this.deps.chronicleRepo) {
            await this.deps.chronicleRepo.appendChronicleEntry({
              playerId: unique.ownerPlayerId,
              roomId: this.systemChronicleNodeId,
              roomSeq: 0,
              entryKind: 'SYSTEM_CHRONICLE',
              publicNarrationId: null,
              privateProseText: `Ấn ký cổ xưa "${unique.name}" trong huyết mạch của ngươi đang dần nguội lạnh sau nhiều ngày vắng bóng. Hãy trở lại hành tẩu để giữ trọn mối giao cảm.`,
              playerInputEcho: null,
              createdAt: nowIso,
            });
          }
        }
      } else {
        untouchedIds.push(unique.uniqueId);
      }
    }

    return {
      scannedCount: candidates.length,
      untouchedIds,
      warnedToGraceIds,
      reclaimedToSeedingIds,
    };
  }
}
