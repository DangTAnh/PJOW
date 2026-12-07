import type { AxiomRepository, CacheSegment, WorldAxiom } from '@pjow/shared-contracts';

export interface MaterialChemistryReaction {
  readonly id: string;
  readonly tagA: string;
  readonly tagB: string;
  readonly resultingTags: readonly string[];
  readonly roomAmbientFlag?: string;
  readonly effectBoost: number;
  readonly diegeticEffect: string;
}

export const MATERIAL_CHEMISTRY_RULES: readonly MaterialChemistryReaction[] = [
  {
    id: 'chem_flammable_ignition',
    tagA: 'flammable',
    tagB: 'ignition',
    resultingTags: ['burning', 'smoke'],
    roomAmbientFlag: 'burning',
    effectBoost: 1,
    diegeticEffect: 'Ngọn lửa bùng lên dữ dội, liếm dọc bề mặt dễ cháy và tỏa khói đen đặc quánh.',
  },
  {
    id: 'chem_oil_ignition',
    tagA: 'oil_soaked',
    tagB: 'ignition',
    resultingTags: ['burning', 'raging_fire', 'smoke'],
    roomAmbientFlag: 'raging_fire',
    effectBoost: 2,
    diegeticEffect: 'Lớp dầu lập tức bén lửa, biến cả khu vực thành biển lửa gầm rú.',
  },
  {
    id: 'chem_wet_lightning',
    tagA: 'wet',
    tagB: 'lightning',
    resultingTags: ['conducted', 'shocked'],
    effectBoost: 1,
    diegeticEffect: 'Tia sét lan truyền chớp nhoáng qua lớp nước ẩm, giật cứng mọi vật chạm đất.',
  },
  {
    id: 'chem_metallic_lightning',
    tagA: 'metallic',
    tagB: 'lightning',
    resultingTags: ['conducted', 'superheated'],
    effectBoost: 1,
    diegeticEffect: 'Khối kim loại rít lên khi dòng điện xuyên qua, tóe tia lửa trắng xóa.',
  },
  {
    id: 'chem_suspended_severed',
    tagA: 'suspended',
    tagB: 'severed_support',
    resultingTags: ['falling_hazard', 'debris'],
    effectBoost: 2,
    diegeticEffect: 'Dây treo đứt phựt, khối vật nặng lao ầm xuống phía dưới theo trọng lực.',
  },
  {
    id: 'chem_burning_water',
    tagA: 'burning',
    tagB: 'water',
    resultingTags: ['extinguished', 'steam_cloud'],
    roomAmbientFlag: 'steam_obscured',
    effectBoost: 1,
    diegeticEffect: 'Nước dội xuống ngọn lửa làm bốc lên màn hơi nước trắng mù mịt.',
  },
] as const;

export interface ChemistryEvaluationResult {
  readonly triggeredReactions: MaterialChemistryReaction[];
  readonly totalEffectBoost: number;
  readonly resultingTags: string[];
  readonly roomAmbientFlags: string[];
  readonly blockedUnverifiedPairs: Array<[string, string]>;
}

/**
 * Deterministic Material Chemistry Matrix evaluator (AX-04).
 * Only triggers reactions for verified canonical tag pairs present in the scene.
 */
export function evaluateMaterialChemistry(
  pairs: ReadonlyArray<readonly [string, string]>,
  verifiedSceneTags?: ReadonlySet<string>,
): ChemistryEvaluationResult {
  const triggeredReactions: MaterialChemistryReaction[] = [];
  const resultingTagSet = new Set<string>();
  const ambientFlagSet = new Set<string>();
  const blockedUnverifiedPairs: Array<[string, string]> = [];

  for (const [rawA, rawB] of pairs) {
    const a = rawA.trim().toLowerCase();
    const b = rawB.trim().toLowerCase();

    if (verifiedSceneTags && (!verifiedSceneTags.has(a) || !verifiedSceneTags.has(b))) {
      blockedUnverifiedPairs.push([a, b]);
      continue;
    }

    for (const rule of MATERIAL_CHEMISTRY_RULES) {
      const matchesForward = rule.tagA === a && rule.tagB === b;
      const matchesReverse = rule.tagA === b && rule.tagB === a;
      if (matchesForward || matchesReverse) {
        if (!triggeredReactions.some((r) => r.id === rule.id)) {
          triggeredReactions.push(rule);
          for (const t of rule.resultingTags) {
            resultingTagSet.add(t);
          }
          if (rule.roomAmbientFlag) {
            ambientFlagSet.add(rule.roomAmbientFlag);
          }
        }
      }
    }
  }

  const totalEffectBoost = Math.min(
    3,
    triggeredReactions.reduce((sum, r) => sum + r.effectBoost, 0),
  );

  return {
    triggeredReactions,
    totalEffectBoost,
    resultingTags: [...resultingTagSet],
    roomAmbientFlags: [...ambientFlagSet],
    blockedUnverifiedPairs,
  };
}

/**
 * 7 Semi-Quantitative Foundational World Axioms (D14).
 * Stored in `world_axioms` and cached at Layer 1 (1-hr TTL) of the Context Pyramid.
 */
export function createFoundationalWorldAxioms(
  nowIso: string = new Date().toISOString(),
): WorldAxiom[] {
  return [
    {
      id: 'axiom-ax-01',
      axiomCode: 'AX-01',
      title: 'Conservation of Energy & Momentum',
      version: 1,
      priorityOrder: 1,
      isActive: true,
      constitutionText:
        'Mọi chuyển động, xung lực, nhiệt lượng và phá hủy đều phải rút năng lượng từ một nguồn xác thực (thể lực, thế năng, hóa năng hoặc trữ lượng Mana). Hiệu suất chuyển đổi tối đa không vượt quá 0.85; mọi lực đẩy đều sinh phản lực ngược chiều. Cấm tuyệt đối năng lượng vô hạn, động cơ vĩnh cửu hay ngoại suy lượng tử/hạt nhân ngoài hiến pháp thế giới.',
      hardBoundsJson: {
        maxEfficiencyCap: 0.85,
        gravityMps2: 9.81,
        forbidInfiniteEnergy: true,
        forbidModernPseudoscience: true,
      },
      updatedAt: nowIso,
    },
    {
      id: 'axiom-ax-02',
      axiomCode: 'AX-02',
      title: 'Mana Particle Mechanics',
      version: 1,
      priorityOrder: 2,
      isActive: true,
      constitutionText:
        'Mana là hạt vật lý phân bố với mật độ môi trường (ambient_mana_density) và mật độ lõi (core_density). Phát xạ hạt Mana đòi hỏi gradient dương (core_density > ambient_mana_density); hạt tự do tán xạ theo bình phương khoảng cách nếu thiếu vật dẫn (conduit). Lưu lượng xả vượt ngưỡng chịu tải kinh mạch (channel_tolerance) lập tức gây phản chấn nhiệt và bỏng rách nội mạch.',
      hardBoundsJson: {
        ambientDensityRange: [0.5, 200.0],
        coreDensityRange: [1.0, 500.0],
        unfocusedNozzleEfficiency: 0.32,
        conduitDispersionFactor: 0.08,
        freeAirDispersionFactor: 0.35,
        severeRuptureExcessRatio: 0.6,
      },
      updatedAt: nowIso,
    },
    {
      id: 'axiom-ax-03',
      axiomCode: 'AX-03',
      title: 'Biological Integrity & Dark Fantasy Wounds',
      version: 1,
      priorityOrder: 3,
      isActive: true,
      constitutionText:
        'Cơ thể xương thịt tuân theo giải phẫu tàn khốc: mất máu động mạch, gãy xương, sốc chấn thương và bỏng kinh mạch làm suy giảm tức thì khả năng hành động. Rơi tự do trên 12m xuống bề mặt cứng gây đa chấn thương chí mạng tức thì không có cảnh báo xác nhận.',
      hardBoundsJson: {
        bodyIntegrityRange: [0, 100],
        lethalFreefallHeightMeters: 12,
        fatalFreefallHeightMeters: 28,
      },
      updatedAt: nowIso,
    },
    {
      id: 'axiom-ax-04',
      axiomCode: 'AX-04',
      title: 'Material Chemistry & Environmental Affordances',
      version: 1,
      priorityOrder: 4,
      isActive: true,
      constitutionText:
        'Tương tác vật chất chỉ được phép dựa trên các nhãn cấu trúc xác thực có mặt trong phòng (flammable, oil_soaked, wet, metallic, suspended, brittle, heavy). Cấm bịa đặt tính chất vật liệu không tồn tại trên thực thể.',
      hardBoundsJson: {
        requireVerifiedTags: true,
        maxChemistryEffectBoost: 3,
      },
      updatedAt: nowIso,
    },
    {
      id: 'axiom-ax-05',
      axiomCode: 'AX-05',
      title: 'Poison, Alchemy & Necromancy Entropy',
      version: 1,
      priorityOrder: 5,
      isActive: true,
      constitutionText:
        'Độc tố và dược phẩm hoạt động theo đường xâm nhập, liều lượng và tích tụ độc tính (toxicity_load). Tử linh thuật không thể hồi sinh hoàn hảo người chết; mọi điều khiển xác thể đòi hỏi xác thật trong phòng, tiêu hao Mana liên tục và chịu phân hủy sinh học theo thời gian thực 1:1.',
      hardBoundsJson: {
        toxicityRange: [0, 100],
        forbidPerfectResurrection: true,
        requirePhysicalCorpse: true,
      },
      updatedAt: nowIso,
    },
    {
      id: 'axiom-ax-06',
      axiomCode: 'AX-06',
      title: 'Spatial Causality & Locality',
      version: 1,
      priorityOrder: 6,
      isActive: true,
      constitutionText:
        'Mọi hành động chỉ tác động tới các thực thể đang hiện diện trong cùng phòng (room_id) hoặc qua cạnh nối world_edges liền kề. Không tồn tại dịch chuyển tức thời xuyên vùng hay tấn công mục tiêu ngoại tuyến.',
      hardBoundsJson: {
        enforceRoomScope: true,
        forbidOfflineTargets: true,
        requireCapabilityForFlightOrTeleport: true,
      },
      updatedAt: nowIso,
    },
    {
      id: 'axiom-ax-07',
      axiomCode: 'AX-07',
      title: 'Economic Conservation & Localized Axiom Exceptions',
      version: 1,
      priorityOrder: 7,
      isActive: true,
      constitutionText:
        'Không hành động tự do nào được phép tạo ra tiền tệ (currency_copper) hay trang bị vĩnh viễn từ hư không. Duy nhất các Năng lực Độc bản 1-of-1 đã qua kiểm định DSL, Power-Budget (<=150 pts) và có điểm yếu phản khắc bắt buộc mới được phép bẻ cong cục bộ một tiên đề cụ thể.',
      hardBoundsJson: {
        forbidExNihiloMinting: true,
        uniquePowerBudgetRange: [90, 150],
        requireMandatoryCounterplayWeakness: true,
      },
      updatedAt: nowIso,
    },
  ];
}

/**
 * Idempotently seeds AX-01..AX-07 into an AxiomRepository.
 */
export async function seedWorldAxioms(
  repo: AxiomRepository,
  nowIso: string = new Date().toISOString(),
): Promise<WorldAxiom[]> {
  const axioms = createFoundationalWorldAxioms(nowIso);
  const stored: WorldAxiom[] = [];
  for (const axiom of axioms) {
    const existing = await repo.getByCode(axiom.axiomCode);
    if (existing) {
      stored.push(existing);
    } else {
      stored.push(await repo.upsertAxiom(axiom));
    }
  }
  return stored;
}

/**
 * Formats active World Axioms into a Layer-1 1-hr TTL cache segment.
 */
export function buildAxiomConstitutionCacheSegment(axioms: readonly WorldAxiom[]): CacheSegment {
  const sorted = [...axioms]
    .filter((a) => a.isActive)
    .sort((a, b) => a.priorityOrder - b.priorityOrder);

  const versionTag = sorted.map((a) => `${a.axiomCode}v${a.version}`).join('_');
  const lines = sorted.map(
    (a) => `[${a.axiomCode}: ${a.title}] ${a.constitutionText}`,
  );

  return {
    cacheKey: `world_axioms:${versionTag}`,
    ttl: '1h',
    content: [
      '=== HIẾN PHÁP TIÊN ĐỀ THẾ GIỚI (WORLD AXIOMS — BẤT BIẾN) ===',
      ...lines,
    ].join('\n'),
  };
}
