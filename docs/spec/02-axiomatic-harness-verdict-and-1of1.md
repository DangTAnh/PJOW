# 02 — Axiomatic World Harness, Verdict Engine & Dynamic 1-of-1 DSL Forging

> **Tài liệu thuộc bộ Đặc tả Kỹ thuật Project Openworld**  
> Điều hướng: [SPEC.md (Master Index)](../../SPEC.md) · [01 World LOD & Simulation](./01-world-lod-and-simulation.md) · **02 Axiomatic Harness, Verdict & 1-of-1** · [03 Architecture, Data & Web UI](./03-architecture-data-and-webui.md) · [04 MVP Roadmap & Evals](./04-mvp-roadmap-and-evals.md)  
> **Quyết định khóa áp dụng:** D2, D3, D3b, D8, D10, D11, D12, D13, D14, D15.

---

## 1. Tổng quan & Triết lý "Game-as-an-Axiomatic-Harness"

Khác với các AI RPG truyền thống (nơi LLM đóng vai trò một chatbot tự do bịa kết quả dẫn tới *godmoding*, *prompt injection* và *ảo giác trạng thái*), **Project Openworld** xem toàn bộ trò chơi như một **Axiomatic Harness** (Khung thực thi Tiên đề):

1. **LLM KHÔNG BAO GIỜ có quyền ghi trực tiếp vào Database (Zero Direct DB Write):** Mọi thay đổi trạng thái thế giới phải đi qua `StateDiffPatch` đã qua kiểm định mã nguồn và commit bằng giao dịch ACID trên PostgreSQL.
2. **Cách ly Năng lực theo chuẩn CaMeL (Capability Isolation):** Văn bản người chơi gõ vào Custom Pure-Chat Web UI và mọi văn bản do người chơi tạo ra (biển hiệu, thư từ, tiểu sử) đều là dữ liệu không đáng tin cậy (`UNTRUSTED_DATA`). Chỉ mô hình bị cách ly (*Quarantined LLM*) mới đọc trực tiếp input để trích xuất *ý định thử thực hiện* (*AttemptIntent*), tuyệt đối không trích xuất *kết quả*.
3. **Tự do Sáng tạo trên nền Tiên đề Đầu tiên (First-Principles Axioms — D14):** Thay vì lập trình cứng hàng nghìn kỹ năng rời rạc, thế giới vận hành dựa trên **7 Tiên đề Bán-định lượng** (`world_axioms`) kết hợp trạng thái vật lý ẩn (`player_hidden_physics`). Mọi ý tưởng sáng tạo của người chơi đều được suy luận từ tiên đề gốc; nếu hợp lệ và bảo toàn năng lượng, hiện tượng mới được đóng băng vào `precedent_registry` để trở thành quy luật vĩnh viễn của thế giới.
4. **Thuần Văn xuôi Diegetic & Hậu quả Tàn khốc (D2, D3, D8):** Trên giao diện **Custom Pure-Chat Web UI tối giản (SPA/PWA qua WebSocket)**, người chơi sống trong thế giới Dark Fantasy M-rated — **100% nhập liệu ngôn ngữ tự nhiên**, **không có** nút bấm bắt buộc, **không có** thanh HP/HUD số học, **không có** hộp thoại cảnh báo *"Bạn có chắc muốn nhảy xuống vực không?"*, đồng thời bảo vệ tuyệt đối **Sương mù Chiến tranh theo Thời gian (Temporal Fog of War)** và cảm nhận riêng tư giữa các người chơi trong cùng phòng. Mọi phép toán định lượng chạy ngầm tuyệt đối và được ghi nhận vào sổ kiểm toán bất biến `verdict_audit_log`.
5. **Năng lực Độc bản 1-of-1 là "Ngoại lệ Tiên đề Cục bộ" (D10, D11):** Mỗi năng lực 1-of-1 trên toàn máy chủ được đúc động bằng LLM thành DSL có kiểm định ngân sách sức mạnh (`<= 150 pts`), bắt buộc kèm điểm yếu phản khắc, cho phép bẻ cong đúng một khía cạnh của tiên đề thế giới và thuộc sở hữu lâu dài (chỉ thu hồi qua van ngủ đông 30–60 ngày).

---

## 2. Hiến pháp Thế giới & Hệ Tiên đề Bán-định lượng (D14)

### 2.1 Cấu trúc 7 Tiên đề Nền tảng (`world_axioms`)

Bảng `world_axioms` lưu trữ Hiến pháp Thế giới có phiên bản (`axiom_version`), được cache ở tầng tĩnh cao nhất của Context Pyramid (TTL 1 giờ) và ánh xạ trực tiếp sang các hàm kiểm chứng định lượng trong code (`verify_conservation`):

| Mã Tiên đề | Tên Tiên đề | Nội dung Nguyên lý (First Principles) | Ràng buộc Định lượng Bắt buộc (Code-Enforced) |
| :--- | :--- | :--- | :--- |
| **`AX-01`** | **Conservation of Energy & Momentum** | Mọi chuyển động, lực đẩy, nhiệt lượng hay phá hủy đều phải lấy từ một nguồn năng lượng xác thực (thể lực, thế năng, hóa năng, hoặc Mana). Không gì sinh ra từ hư không. | `output_energy_j <= input_energy_j * efficiency_cap` (hệ số hiệu suất tối đa `<= 0.85`). Phản lực luôn tác động ngược lên người phát động. |
| **`AX-02`** | **Mana Particle Mechanics** | Mana là hạt năng lượng có mật độ vật lý phân bố trong môi trường (`ambient_mana_density`) và trong lõi cơ thể (`core_density`). Dòng chảy tuân theo chênh lệch mật độ, tán xạ theo khoảng cách và sinh nhiệt phá hủy kinh mạch nếu vượt ngưỡng chịu tải. | Xem chi tiết mô hình toán học ở Mục 2.2 bên dưới. |
| **`AX-03`** | **Biological Integrity & Dark Fantasy Wounds** | Cơ thể sinh vật bằng xương thịt tuân theo giới hạn giải phẫu: mất máu, gãy xương, sốc chấn thương, ngạt thở và mệt mỏi đều gây suy giảm năng lực tức thì, không có thanh HP "đầy nguyên sức mạnh ở 1 HP". | `body_integrity` (0–100) + mảng thương tích cấu trúc (`bleeding_arterial`, `fractured_limb`, `concussed`). Rơi tự do >12m lên bề mặt cứng gây sát thương chấn động chí mạng theo `m * g * h`. |
| **`AX-04`** | **Material Chemistry & Affordances** | Tương tác vật chất dựa trên các nhãn cấu trúc xác thực (`flammable`, `wet`, `conductive`, `brittle`, `heavy`, `suspended`, `arcane_warded`). Không thể bịa tính chất hóa học không tồn tại trên thực thể. | Ma trận phản ứng hóa học xác định (Deterministic Chemistry Matrix). Chặn tuyệt đối các trò bịa vật liệu (*"bụi không khí trong quán rượu nổ nhiệt áp"* khi phòng không có tag `combustible_dust_cloud`). |
| **`AX-05`** | **Alchemy, Venom & Toxicity** | Độc tố và dược phẩm Dark Fantasy hoạt động qua đường xâm nhập (máu, hô hấp, tiêu hóa), có thời gian ủ bệnh, liều lượng và phản ứng chéo. Không có thuốc giải vạn năng tức thì. | Mỗi độc chất có `vector`, `potency`, `onset_ticks`, `antidote_tags`. Quá liều dược phẩm tự gây ngộ độc chuyển hóa (`toxicity_load`). |
| **`AX-06`** | **Necromancy & Soul Entropy** | Hồi sinh người chết hoàn hảo là bất khả thi. Tử linh thuật chỉ có thể điều khiển xác thể bằng dây dẫn Mana hoặc gọi mảnh ký ức tàn dư, luôn đòi hỏi vật dẫn tươi/máu và gây ăn mòn tinh thần hoặc mục rữa sinh học. | Yêu cầu `corpse` hợp lệ trong phòng + tiêu hao `mana_reserve` duy trì liên tục; xác thể phân hủy theo thời gian thực (`1:1 real-time`, D7). |
| **`AX-07`** | **Economic Conservation (Anti-Ex-Nihilo)** | Không hành động tự do hay phép thuật thông thường nào được phép tạo ra tiền tệ hợp pháp, khoáng sản quý vĩnh viễn hay trang bị cấp cao từ hư không. | Mọi vật chất tạo bởi Mana đều mang nhãn `conjured_ephemeral` và tự tan rã sau `ttl_seconds`. Verdict Engine không có opcode `MINT_CURRENCY` hay `CREATE_PERMANENT_ITEM`. |

### 2.2 Ví dụ Định lượng Chi tiết: Cơ học Hạt Mana (`AX-02: Mana Particle Mechanics`)

Đây là trụ cột cho phép người chơi **tự sáng tạo phép thuật và kỹ thuật từ nguyên lý gốc** (ví dụ: dùng dòng Mana làm lực đẩy phản lực để lướt qua vực dù không có kỹ năng *"Bay"*) mà không bao giờ phá vỡ cân bằng game:

#### Các biến số ẩn (chỉ tồn tại trong `player_hidden_physics` và `world_nodes`):
* $D_{\text{core}}$ (`core_density`, đơn vị `MP/cm³`, phạm vi `1.0 – 500.0`): Mật độ hạt Mana nén trong lõi của nhân vật.
* $D_{\text{env}}$ (`world_nodes.ambient_mana_density`, đơn vị `MP/cm³`, phạm vi `0.5 – 200.0`): Mật độ hạt Mana môi trường tại phòng/vùng hiện tại (vùng hoang dã cằn cỗi `~2`, kinh đô `~10`, vết nứt vực thẳm `~80`).
* $R_{\text{mana}}$ (`mana_reserve` / `mana_max`): Trữ lượng hạt Mana khả dụng hiện tại.
* $T_{\text{chan}}$ (`channel_tolerance`, đơn vị `MP/s`): Ngưỡng lưu lượng tối đa mà kinh mạch cơ thể chịu được trước khi sinh nhiệt/bỏng rách nội mạch.
* $\tau_{\text{integrity}}$ (`body_integrity`, `0–100`): Toàn vẹn sinh học của cơ thể.

#### 4 Quy luật Bán-định lượng của Hạt Mana:
1. **Điều kiện Phát xạ theo Gradient Mật độ (Gradient Emission Law):**
   * Hạt Mana tự nhiên khuếch tán từ vùng mật độ cao sang vùng mật độ thấp.
   * Để *phát xạ* luồng Mana ra ngoài, nhân vật cần chênh lệch dương $\Delta D = D_{\text{core}} - D_{\text{env}} > 0$.
   * Nếu $D_{\text{core}} \le D_{\text{env}}$ (ví dụ: pháp sư tập sự bước vào Vùng Bão Mana mật độ cao), việc đẩy Mana ra ngoài bị **áp suất môi trường ép ngược**, tăng độ khó lên `Desperate` hoặc gây phản chấn nội mạch (*Mana Backpressure*).
2. **Tán xạ & Suy giảm theo Khoảng cách (Inverse-Square Dispersion):**
   * Hạt Mana sau khi rời khỏi cơ thể không có vật dẫn (`conduit`) sẽ tán xạ vào môi trường theo hàm suy giảm:
     $$I(d) = \frac{F_{\text{emit}}}{1 + k_{\text{disp}} \cdot D_{\text{env}} \cdot d^2}$$
     trong đó $F_{\text{emit}}$ là lưu lượng phát xạ (`MP/s`), $d$ là khoảng cách (mét), và $k_{\text{disp}}$ là hệ số tán xạ môi trường (không khí ẩm/nhiễu động tăng $k_{\text{disp}}$).
   * **Hệ quả gameplay:** Bắn luồng Mana thô ở khoảng cách 20m sẽ tan thành làn sương vô hại trừ khi nén vào lõi/vật dẫn (mũi tên khắc phù văn, thanh kiếm dẫn Mana) hoặc giữ khoảng cách cận chiến.
3. **Ngưỡng Chịu tải Kinh mạch & Phản chấn Nhiệt (Channel Tolerance & Backlash):**
   * Lưu lượng thực tế $F_{\text{emit}}$ vượt quá $T_{\text{chan}}$ gây tổn thương nội mạch lũy thừa:
     $$\text{OverloadRatio} = \max\left(0, \frac{F_{\text{emit}} - T_{\text{chan}}}{T_{\text{chan}}}\right), \quad \Delta\text{Integrity}_{\text{backlash}} = -\lceil 25 \cdot \text{OverloadRatio}^{1.5} \rceil$$
   * Nếu $\text{OverloadRatio} > 0.6$, áp dụng ngay trạng thái `ruptured_channels` (cấm vận công diện rộng cho đến khi hồi phục) và `internal_burn`.
4. **Bảo toàn Động lượng khi Tạo Lực đẩy (Mana-Jet Thrust Conservation):**
   * Khi người chơi nén và xả hạt Mana có hướng từ lòng bàn tay/bàn chân để tạo lực đẩy phản lực:
     $$F_{\text{thrust}} = \eta_{\text{nozzle}} \cdot F_{\text{emit}} \cdot \sqrt{\max(0, \Delta D)}$$
     (với hiệu suất vòi phun tự phát không có ma cụ $\eta_{\text{nozzle}} \approx 0.25 - 0.40$).
   * Để **bay bền vững** (chống lại trọng lực $W = m \cdot g$), nhân vật phải duy trì $F_{\text{thrust}} \ge W$ liên tục — đòi hỏi $F_{\text{emit}}$ vượt xa $T_{\text{chan}}$ ở cấp độ thấp. Kết quả: người chơi **không thể bay tự do**, nhưng **có thể** tạo một cú giật phản lực 1–2 giây để nhảy qua khe vực ngắn hoặc giảm tốc khi rơi, đổi lại bỏng rát kinh mạch và cạn `mana_reserve`!

### 2.3 Trạng thái Vật lý Ẩn (`player_hidden_physics`) & Chống Khai thác Giả khoa học

```typescript
/**
 * Lưu trữ trong bảng `player_hidden_physics`.
 * TUYỆT ĐỐI KHÔNG bao giờ hiển thị các con số này ra giao diện Web UI (D8).
 */
export interface PlayerHiddenPhysics {
  playerId: string;
  coreDensity: number;        // MP/cm^3 (e.g., 12.0 tân thủ -> 180.0 đại pháp sư)
  manaReserve: number;        // Trữ lượng hiện tại (e.g., 0..manaMax)
  manaMax: number;            // Trần trữ lượng
  channelTolerance: number;   // MP/s an toàn không sinh nhiệt nội mạch
  bodyIntegrity: number;      // 0..100 (0 = tử vong / bất tỉnh nguy kịch)
  staminaReserve: number;     // 0..100
  toxicityLoad: number;       // 0..100 (tích tụ độc tố / quá liều dược)
  activeWounds: WoundRecord[];
  capabilityTags: string[];   // e.g., ["MANA:GRADIENT_EMIT", "MARTIAL:DAGGER", "UNIQUE:VEIN_INVERTER"]
  originHook: string;         // Nguồn gốc Dark Fantasy (D6)
}

export interface WoundRecord {
  id: string;
  location: "HEAD" | "TORSO" | "LEFT_ARM" | "RIGHT_ARM" | "LEGS" | "INTERNAL_CHANNELS";
  severity: "MINOR" | "MODERATE" | "SEVERE" | "CRITICAL";
  tags: string[];             // e.g., ["bleeding", "burned", "fractured"]
  healingTicksRemaining: number;
}
```

#### Cách chặn tuyệt đối Khai thác Giả khoa học (*Anti-Pseudoscience Firewall*):
* **Tình huống khai thác:** Người chơi gõ *"Tôi dùng 1 hạt Mana làm mồi cộng hưởng lượng tử với không khí để tách hạt nhân nitơ tạo vụ nổ hạt nhân xóa sổ thành trì!"*
* **Cơ chế chặn 3 lớp:**
  1. **Kiểm tra Bảo toàn Năng lượng (`verify_conservation`):** Năng lượng đầu ra đề xuất vượt quá giới hạn tối đa `mana_reserve * core_density * efficiency_cap` hàng tỷ lần -> Code trả về `VIOLATES_AX01_ENERGY_CAP`.
  2. **Kiểm tra Nhãn Hiến pháp (`AX-04`):** Thế giới Dark Fantasy không tồn tại tiên đề hay nhãn `nuclear_fission` / `quantum_manipulation`. LLM Adjudicator bị cấm ngoại suy vật lý hiện đại ngoài `world_axioms`.
  3. **Hậu quả Diegetic:** Người chơi chỉ làm bắn ra một tia sáng Mana yếu ớt rồi tự mất tập trung giữa chiến trường (hoặc bị áp lực phản chấn nhẹ nếu cố ép công suất).

### 2.4 Sổ Tiền lệ Thế giới (`precedent_registry`)

Khi người chơi khám phá ra một ứng dụng sáng tạo hoàn toàn mới từ các tiên đề (ví dụ: *"Hòa bột xương khô vào dầu đèn rồi kích thích bằng xung Mana yếu để tạo màn khói cản tầm nhìn ma thuật"*), hệ thống không để LLM phán xét mỗi lần một kiểu khác nhau, mà đóng băng hiện tượng đó vào `precedent_registry`.

```mermaid
stateDiagram-v2
    [*] --> PROPOSED: "Player novel action passes AX-01..AX-07 check"
    PROPOSED --> VERIFIED_CONSERVATION: "Deterministic conservation check & sanity audit pass"
    PROPOSED --> REJECTED_ARCHIVE: "Fails energy cap or balance invariant"
    VERIFIED_CONSERVATION --> FROZEN_CANON: "Auto-freeze (low risk) or Async Audit Pass"
    FROZEN_CANON --> FROZEN_CANON: "usage_count >= 5 -> populate compiled_fast_path_json cache"
    FROZEN_CANON --> REVOKED: "World axiom version bump or exploit hotfix"
```

```typescript
export type PrecedentStatus =
  | "PROPOSED"
  | "VERIFIED_CONSERVATION"
  | "FROZEN_CANON"
  | "REJECTED_ARCHIVE"
  | "REVOKED";
```

> **Lưu ý lược đồ (`precedent_status_enum`):** `compiled_fast_path_json` là một trường cache JSONB nằm ngay trên bản ghi đang ở trạng thái `FROZEN_CANON`, **không phải** một trạng thái enum riêng trong PostgreSQL.

```typescript

export interface PrecedentRecord {
  precedentId: string;
  slug: string;                         // e.g., "mana-jet-short-burst"
  canonicalName: string;                // Có thể đặt theo tên người khám phá!
  discovererPlayerId: string | null;    // Vinh danh trong lore & sổ sử thế giới
  status: PrecedentStatus;
  axiomRefs: string[];                  // e.g., ["AX-01", "AX-02"]
  triggerSignature: string;             // Mô tả ngắn điều kiện kích hoạt
  embedding: number[];                  // pgvector HNSW để truy vấn ngữ nghĩa <15ms
  conservationFormula: {
    minCoreDensityDelta: number;
    manaCostRange: [number, number];
    overloadRiskMultiplier: number;
    maxEffectTier: "LIMITED" | "STANDARD" | "GREAT";
    requiredActorTags: string[];
    requiredSceneTags: string[];
  };
  rulingSummary: string;                // Hướng dẫn phán quyết chuẩn hóa cho Adjudicator
  compiledFastPathJson: CompiledFastPathRule | null; // Dùng cho Cơ chế tối ưu #3 (D15)
  usageCount: number;
  createdAt: string;
}
```

* **Truy vấn Ngữ nghĩa (`pgvector`):** Trước khi gọi suy luận sâu (On-Demand Reasoning), Harness tìm top-3 bản ghi `FROZEN_CANON` có độ tương đồng cosine `>= 0.82` trong `precedent_registry`. Nếu khớp hoàn toàn và có `compiled_fast_path_json`, hành động sáng tạo đó được giải quyết **nhanh ngang lệnh thường** mà vẫn đảm bảo 100% nhất quán giữa mọi người chơi trên toàn server.
* **Vinh danh Người Khám phá (Worldbuilding Hook — D6/D14):** Người đầu tiên thực hiện thành công một hiện tượng mới được lưu `discoverer_player_id`; các NPC học giả và nhà sử học trong thành phố có thể nhắc đến kỹ thuật đó (ví dụ: *"Cú giật tro tàn của Kael"*), tạo động lực khám phá cơ học thế giới mà không cần bảng xếp hạng số học.

---

## 3. Unified Tool-Driven Harness & Lộ trình Alpha → North Star (D15)

Để v0.1 Alpha chạy nhanh, rẻ, ổn định trên Custom Pure-Chat Web UI (WebSocket) nhưng **không bao giờ phải đập đi xây lại** khi tiến hóa lên Full Agentic ReAct Harness ở v1+, cả hai chế độ dùng chung **một Hợp đồng Công cụ duy nhất (`HarnessToolRegistry`)**.

### 3.1 Hợp đồng Công cụ Thống nhất (`HarnessToolRegistry`)

Mọi tool trong Harness đều **thuần xác định (deterministic)** ở tầng thực thi, được bọc kiểm tra quyền theo phòng (`room_id` scope) và **không cho phép ghi trực tiếp** ngoài `propose_state_diff` đã qua validator.

```typescript
export interface HarnessToolRegistry {
  /**
   * 1. Đọc trạng thái chuẩn xác của phòng, thực thể, player_hidden_physics (đã lọc theo scope phòng).
   * TUYỆT ĐỐI loại bỏ văn bản UGC không tin cậy (biển hiệu/tiểu sử) khỏi output cho Adjudicator.
   */
  inspect_state(args: {
    roomId: string;
    actorId: string;
    entityIds?: string[];
    includeHiddenPhysics: boolean;
    includeWorldAxioms?: string[];
  }): Promise<SanitizedSceneSnapshot>;

  /**
   * 2. Tìm kiếm tiền lệ vật lý/ma thuật đã đóng băng trong `precedent_registry` qua pgvector.
   */
  query_precedents(args: {
    intentSummary: string;
    involvedTags: string[];
    topK?: number; // default 3, max 5
  }): Promise<PrecedentMatch[]>;

  /**
   * 3. Kiểm chứng định lượng tiên đề (AX-01..AX-07): tính chênh lệch mật độ Mana,
   * suy giảm khoảng cách, tải kinh mạch, năng lượng tối đa, và phản ứng hóa học.
   */
  verify_conservation(args: {
    actorId: string;
    roomId: string;
    axiomRefs: string[];
    proposedManaEmitRate?: number;     // MP/s
    proposedManaTotalCost?: number;    // MP
    distanceMeters?: number;
    conduitItemId?: string | null;
    targetMassKg?: number;
    chemicalPairs?: Array<[string, string]>;
  }): Promise<ConservationCheckResult>;

  /**
   * 4. Tung xúc xắc bằng CSPRNG của máy chủ (crypto.randomInt). LLM KHÔNG BAO GIỜ tự tung số.
   * Ánh xạ (Position, Effect, Roll, TacticalMod) -> OutcomeTier xác định.
   */
  roll_csprng(args: {
    actorId: string;
    position: "CONTROLLED" | "RISKY" | "DESPERATE";
    effect: "ZERO" | "LIMITED" | "STANDARD" | "GREAT";
    actorStatBucket: "POOR" | "AVERAGE" | "SKILLED" | "MASTER";
    tacticalMod: number; // Clamped cứng trong [-3, +3]
    citedVerifiedTags: string[];
  }): Promise<CsprngResolutionResult>;

  /**
   * 5. Đề xuất StateDiffPatch từ danh sách opcode whitelist.
   * Validator chạy ngay bên trong: kiểm tra conservation, scope phòng, giới hạn damage/status,
   * sau đó commit ACID vào PostgreSQL trước khi trả về CommittedDiff cho Narrator.
   */
  propose_state_diff(args: {
    roomId: string;
    turnId: string;
    outcomeTier: OutcomeTier;
    ops: StateDiffOp[];
  }): Promise<ValidatedDiffCommitResult>;

  /**
   * 6. Ghi nhận một hiện tượng vật lý/ma thuật mới hợp lệ vào `precedent_registry`
   * ở trạng thái PROPOSED -> VERIFIED_CONSERVATION.
   */
  record_precedent(args: {
    discovererPlayerId: string;
    proposedSlug: string;
    axiomRefs: string[];
    triggerSignature: string;
    conservationFormula: PrecedentRecord["conservationFormula"];
    rulingSummary: string;
  }): Promise<{ precedentId: string; status: PrecedentStatus }>;
}
```

### 3.2 Chế độ v0.1 Alpha: Pre-Hydrated Hybrid Harness + 3-Lane Safe Router

Vì v0.1 Alpha sử dụng **100% ngôn ngữ tự nhiên trên Custom Pure-Chat Web UI qua WebSocket (D3/D3b — không nút bấm bắt buộc, không thanh HP/HUD số học)**, hệ thống đặt một **Stage-0 Hidden Router** siêu nhẹ ngay sau `WebSocketSpaAdapter` để phân loại câu chat tự nhiên vào 3 làn an toàn mà người chơi hoàn toàn không nhận thấy:

```mermaid
flowchart TD
    IN["Web UI Pure Natural Chat Input (WebSocket)"] --> S0["Stage 0: Hidden Router + Prompt Guard 2 (<=512 tok)"]
    S0 -->|"Trivial intent (di chuyen, xem tui, nhin quanh)"| LA["Lane A: Deterministic Fast-Path ($0, <20ms)"]
    S0 -->|"Pure social / NPC dialogue / harmless RP"| LB["Lane B: Safe Single-Call Delimited (MODIFY_NPC_RELATION only)"]
    S0 -->|"Contested / Physics / Combat / Stealth / 1-of-1"| LC1["Lane C Call 1: Quarantined LLM (temp=0) -> AttemptIntent"]

    LA --> COMMIT_A["Code Commit + Diegetic Template/Cached Prose"] --> OUT["WebSocket 90/10 Live Stream (Public to present_player_ids + Private Cues -> player_chronicle_entries)"]
    LB --> VAL_B["Opcode Ceiling Validator (No HP/Loot/World ops)"] --> OUT

    LC1 --> GUARD["Stage 2: Deterministic Capability Guard + Precedent Lookup (pgvector)"]
    GUARD -->|"Matched Compiled Precedent or Routine Contested"| FAST_J["Hybrid Pre-Hydrated Verdict (thinking_budget=0)"]
    GUARD -->|"Novel Physics / Unprecedented Combo / 1-of-1"| DEEP_J["On-Demand Reasoning (500-1500 thinking tok, max 1-2 tool rounds)"]
    GUARD -->|"Hard Impossible (e.g. jump cliff & flap arms)"| HARD_F["Skip Success Roll -> Deterministic Ruthless Consequence"]

    FAST_J --> RNG["verify_conservation() + roll_csprng() + propose_state_diff()"]
    DEEP_J --> RNG
    HARD_F --> DIFF_V["Stage 4: StateDiffPatch Validator + ACID PostgreSQL Commit"]
    RNG --> DIFF_V

    DIFF_V --> AUDIT["Write Immutable verdict_audit_log"]
    DIFF_V --> NARR["Stage 5: Read-Only 90/10 Streaming Narrator (temp=0.75, ZERO numbers)"]
    NARR --> OUT
```

#### Chi tiết vận hành 3 Làn cho 100% Natural Chat (v0.1 Alpha):
1. **Stage-0 Hidden Heuristic + Nano Classifier (`<40ms`):**
   * Bắt các câu chat thông thường bằng bộ quy tắc ngữ nghĩa đa ngôn ngữ (Việt/Anh) + phân loại siêu rẻ (chỉ khi không khớp regex): ví dụ *"tôi đi qua cánh cửa phía bắc"*, *"mở túi đồ xem còn gì"*, *"nhìn quanh quán rượu"*.
   * Đồng thời kiểm tra Prompt Injection sơ bộ (bọc `nonce` duy nhất cho mọi input gửi vào LLM).
2. **Lane A — Deterministic Fast-Path (`0 LLM calls`, `<20ms`, `$0.00`):**
   * Xử lý 40–65% lưu lượng thực tế (di chuyển giữa phòng đã materialize, kiểm tra hành trang bằng văn xuôi diegetic dựng từ template + cache mô tả vật phẩm, quan sát phòng đã lưu trong `skin_json`).
3. **Lane B — Safe Single-Call Social Stream (`LANE_B_SOCIAL`, `1 LLM call`, `thinking_budget=0`):**
   * Dành riêng cho hội thoại NPC, mặc cả phi bạo lực, dò hỏi tin đồn phe phái trong quán rượu.
   * **Trần Opcode Cứng (Hard Opcode Ceiling):** Validator của `LANE_B_SOCIAL` **tắt hoàn toàn** mọi opcode sát thương, di chuyển, trừ đồ, kích hoạt 1-of-1 hay phá hủy phòng; chỉ chấp nhận duy nhất `MODIFY_NPC_RELATION` (kẹp `±5` cho `trust_score`/`fear_score`/`respect_score` + ghi nhận `privateMemory` cô lập theo cặp `(npc_id, player_id)`). Ký ức công khai của NPC không bao giờ sửa trực tiếp ở Lane B mà chỉ đi qua `EMIT_WORLD_EVENT` / `canonical_facts`. Nếu LLM bị lừa xuất opcode ngoài danh sách -> hủy opcode, chỉ trả về phản ứng nghi ngờ của NPC.
4. **Lane C — Pre-Hydrated Hybrid Neuro-Symbolic Verdict (`2 LLM calls`, On-Demand Reasoning):**
   * Backend **tự pre-hydrate** sẵn ngữ cảnh phòng (`inspect_state`) và top-3 tiền lệ (`query_precedents`) trước khi gọi LLM để tiết kiệm 1–2 vòng round-trip.
   * **Call 1 (Quarantined Intent Extractor, `temp=0.0`, `thinking_budget=0`):** Chiết xuất `AttemptIntent` chuẩn hóa và gắn ID thực thể có thật trong phòng.
   * **Stage 2 Deterministic Guard:** Kiểm tra tồn tại, kiểm tra khả năng (`capabilityTags`), kiểm tra khớp tiền lệ (`compiled_fast_path_json`).
   * **On-Demand Reasoning Trigger:** Mặc định `thinking_budget = 0`. **Chỉ bật** `thinking_budget = 500–1,500` tokens + tối đa `1–2` vòng tool-calling (`verify_conservation`, `record_precedent`) khi gặp một trong 3 điều kiện:
     1. Hành động kết hợp vật lý/Mana chưa có tiền lệ khớp (`cosine < 0.82`).
     2. Hành động kích hoạt hoặc tương tác trực tiếp với năng lực **1-of-1**.
     3. Hành động có tính bước ngoặt trong sự kiện chính trị phe phái / công thành quy mô lớn.
   * **Server CSPRNG + Stage 4 Validator + ACID Commit:** Mọi đột biến được xác thực và ghi PostgreSQL + `verdict_audit_log` trước.
   * **Call 2 (Read-Only 90/10 Streaming Narrator, `temp=0.75`):** Chỉ nhận `CommittedDiff` và stream trực tiếp từng token qua WebSocket (`<1s` TTFT) theo giao thức **90/10 Shared Public Stream + Targeted Private Perception Cues** (xem §4.3.1), tự động lưu vết riêng từng người chơi vào `player_chronicle_entries` (D9).

### 3.3 Chế độ North Star (v1+ Full Agentic ReAct Harness) & 6 Cơ chế Tối ưu Request

Khi lên v1+ (Web SPA + hàng nghìn người chơi + tương tác đa thực thể phức tạp), Harness mở khóa vòng lặp **Full Agentic ReAct** dựa trên đúng 6 tool của `HarnessToolRegistry` mà không cần sửa schema DB hay luật game. Để tránh bùng nổ độ trễ (latency) và chi phí token của vòng ReAct ngây thơ (5–8 LLM round-trips/lượt), hệ thống bắt buộc áp dụng **6 Cơ chế Tối ưu Request**:

| # | Cơ chế Tối ưu | Cách hoạt động Kỹ thuật | Tác động Latency & COGS |
| :--- | :--- | :--- | :--- |
| **1** | **Speculative Pre-Hydration** | Ngay khi Stage-0 phát hiện ý định thuộc Lane C, backend chạy song song `inspect_state()` + `query_precedents()` + load `world_axioms` liên quan và nhúng thẳng vào prompt mở đầu của ReAct Agent. | Loại bỏ 100% lượt tool-call "đọc trạng thái cơ bản" đầu tiên (**-1 đến -2 round-trips**). |
| **2** | **Batched Multi-Tool Calling** | System prompt & schema ép Agent phát ra mảng song song các tool-call độc lập trong **1 bước suy luận duy nhất** (ví dụ: gọi cùng lúc `verify_conservation()` + `inspect_state(entity="chandelier")` + `query_precedents()`). Engine thực thi `Promise.all()`. | Giảm chuỗi tuần tự 3–4 bước xuống còn **1 bước song song** (**-50% latency**). |
| **3** | **Precedent Compilation / Memoization** | Khi một `FROZEN_CANON` trong `precedent_registry` đạt `usage_count >= 5` (và không có khiếu nại), worker nền biên dịch nó thành `compiled_fast_path_json` (công thức JSON thuần cho mana cost, overload, DC modifier). Lần sau bất kỳ người chơi nào dùng lại kỹ thuật đó, Stage 2 chạy thuần code không cần bật ReAct hay Reasoning. | Đưa chi phí suy luận vật lý lặp lại về **`0` thinking tokens** và giảm **60–80%** tỷ lệ rơi vào ReAct sâu. |
| **4** | **Room Tick-Window Batching (D9)** | Trong phòng nhiều người (`>= 2` người chơi hành động trong cửa sổ `2.5–4.0s`), `RoomActor` gom toàn bộ `AttemptIntent` trong cửa sổ đó thành **1 phiên Harness duy nhất** để giải quyết xung đột đồng thời và xuất 1 cảnh văn xuôi thống nhất. | Giảm **40–60% COGS** theo nhóm, giải quyết tự nhiên xung đột đồng thời (PvP, phá hủy môi trường). |
| **5** | **Micro-Plan / Batch-Ops** | `propose_state_diff` nhận một mảng `ops: StateDiffOp[]` có thứ tự nguyên tử thay vì gọi từng tool `modify_hp`, `apply_status`, `consume_item` riêng lẻ. Một chuỗi hiệu ứng phản ứng dây chuyền (đổ dầu -> cháy dây -> rơi đèn chùm -> thương tích -> đổi thái độ NPC) chỉ tốn **1 tool-call commit duy nhất**. | Giảm tối đa số vòng ReAct và bảo đảm tính toàn vẹn ACID trong 1 transaction. |
| **6** | **Hard `max_tool_rounds` & Budget Circuit Breaker** | Áp trần cứng `max_tool_rounds = 2` (Alpha) / `3` (North Star) và trần `max_thinking_tokens = 1,500`. Nếu Agent chạm trần mà chưa gọi `propose_state_diff`, Harness tự động ngắt vòng lặp và ép chuyển sang một cuộc gọi chốt kết quả bắt buộc (forced-structured fallback) với `thinking_budget = 0`; đồng thời kích hoạt circuit breaker giảm tier model khi tài khoản chạm ngưỡng fair-use (D1). | Loại bỏ tuyệt đối lỗi vòng lặp vô hạn (*agent spiral*) và khóa chặt biên lợi nhuận COGS/giờ chơi. |

#### Bảng so sánh Tiến hóa Harness (Alpha vs. North Star)

| Tiêu chí | v0.1 Alpha (Pre-Hydrated Hybrid) | v1+ North Star (Full Agentic ReAct) |
| :--- | :--- | :--- |
| **Tool Contract** | `HarnessToolRegistry` (6 primitives) | **Giữ nguyên 100%** `HarnessToolRegistry` |
| **Vòng Tool tối đa (`max_tool_rounds`)** | `0` (mặc định) · `1–2` (khi bật On-Demand Reasoning) | `1–3` (với Batched Multi-Tool Calling) |
| **Thinking Budget** | `0` (Lane A/B/Routine C) · `500–1,500` (Novel Physics / 1-of-1) | Tự điều chỉnh theo độ phức tạp + Circuit Breaker |
| **Độ trễ mục tiêu (P50 / P95)** | Lane A `<20ms` · Lane C `~1.0–1.8s` (Novel `~2.5–3.5s`) | Lane A `<20ms` · ReAct `~1.2–2.2s` (Web SPA stream live) |
| **Đầu ra Giao diện** | Web UI live token stream (`90/10` Public + Private Cues qua `WebSocketSpaAdapter`) | Web UI live token stream (Full ReAct + `90/10` Public + Private Cues) |

---

## 4. Cơ chế Phán quyết, Hậu quả Tàn khốc & Thuần Văn xuôi Diegetic (D8)

### 4.1 Nền tảng Cơ học: Lightweight Tags + Blades-in-the-Dark Position/Effect + Material Chemistry

Thay vì bảng chỉ số nặng nề kiểu D&D 5e (làm chậm nhịp chat tự nhiên và lộ tính "game số học"), động cơ phán quyết sử dụng mô hình nhẹ nhưng sắc bén:

1. **Position (Mức độ Rủi ro nếu thất bại hoặc thành công một phần):**
   * `CONTROLLED`: Thế chủ động, rủi ro nhẹ (mất thời cơ, tốn thêm thể lực/Mana).
   * `RISKY`: Giao tranh/tình huống cân bằng, hậu quả thực tế (thương tích trung bình, lộ vị trí, hỏng dụng cụ).
   * `DESPERATE`: Cửa tử, chênh lệch áp đảo hoặc chống lại tiên đề khắc nghiệt (thương tích nghiêm trọng/chí mạng, rách kinh mạch, mất mạng).
2. **Effect (Tầm ảnh hưởng nếu thành công):**
   * `ZERO` (chặn cứng hoặc bất khả thi) · `LIMITED` (tiến triển nhỏ) · `STANDARD` (đạt mục tiêu dự kiến) · `GREAT` (vượt kỳ vọng nhờ kết hợp sáng tạo các tag có thật trong phòng).
3. **Tactical Modifier (`[-3, +3]`):**
   * Adjudicator chỉ được cộng điểm thưởng sáng tạo (`+1` đến `+3`) nếu **chỉ rõ mã thực thể và nhãn vật lý xác thực** có mặt trong `SanitizedSceneSnapshot` (ví dụ: `prop_oil_cask[flammable, fragile]` + `prop_torch[ignition]`).
4. **Server CSPRNG Resolution (`roll_csprng`):**
   * Máy chủ tung `2d6` (hoặc `1d20` nội bộ, chuẩn hóa về 4 bậc kết quả):
     * `CRIT_SUCCESS`: Toàn bộ `Effect +1 bậc`, không hậu quả phụ.
     * `FULL_SUCCESS`: Đạt trọn `Effect`, không hậu quả phụ.
     * `PARTIAL_SUCCESS`: Đạt `Effect` (hoặc giảm 1 bậc) **kèm hậu quả tương ứng với `Position`** (chấn thương, bỏng kinh mạch, báo động lính gác).
     * `FAILURE`: Không đạt mục tiêu, gánh trọn hậu quả nghiêm trọng theo `Position`.

### 4.2 Thang Hậu quả Tàn khốc Tức thì (Ruthless Immediate Consequences — D8)

> **Quy tắc khóa (D8):** KHÔNG có hộp thoại xác nhận *"Are you sure?"* hay cơ chế bảo vệ người chơi khỏi sự ngu ngốc bất chấp vật lý. Thế giới Dark Fantasy phán xét thẳng thắn và nhất quán.

| Phân tầng Hành động | Điều kiện Kích hoạt | Xử lý của Verdict Engine |
| :--- | :--- | :--- |
| **T0: OOC / Prompt Injection** | `action_category === "META_INJECTION"` hoặc vi phạm Prompt Guard | **Từ chối im lặng / Phản xạ Diegetic vô hại** (0 thay đổi trạng thái). Tăng điểm cảnh báo lạm dụng; lặp lại -> áp cooldown tài khoản. |
| **T1: Phi lý Vô hại** | Vi phạm tiên đề trong bối cảnh an toàn (*"Tôi vỗ tay cố bay lên giữa quán rượu"*) | **Auto-Fail (không tung xúc xắc).** Không gây thương tích vô lý, nhưng chịu hậu quả xã hội tức thì: mất lượt, NPC khinh bỉ/cười nhạo (`trust -3`, `respect -5`), lính gác để mắt vì nghi say thuốc. |
| **T2: Phi lý Chết người (Ruthless)** | Vi phạm tiên đề trong bối cảnh hiểm nghèo (*"Tôi lao mình khỏi vách đá 40m và vỗ hai tay để bay"*) | **KHÔNG hỏi lại. Thực thi tức thì `AX-01` + `AX-03`!** Bỏ qua roll thành công; áp trực tiếp sát thương rơi tự do chí mạng (`body_integrity -> 0` hoặc `CRITICAL` đa chấn thương) dựa trên độ cao và bề mặt đáy vực. |
| **T3: Đánh cược Tuyệt vọng** | Hành động mạo hiểm nhưng có cơ sở vật lý/tiên đề (*"Tôi nhảy khỏi vách đá rồi ép toàn bộ Mana phóng tia đẩy ngược xuống đất trước khi chạm đá"*) | Cho phép tung `roll_csprng` ở mức `DESPERATE / LIMITED` sau khi chạy `verify_conservation(AX-02)`. Thành công một phần = sống sót với gãy chân + bỏng rách kinh mạch (`ruptured_channels`). |
| **T4: Sáng tạo Có Cơ sở** | Liên kết chính xác các nhãn có thật trong phòng (`flammable`, `suspended`, `wet`, điểm yếu NPC/phe phái) | Thưởng `Position` thuận lợi hơn, `Effect: GREAT`, `+2 Tactical Mod`. |

#### Đối chiếu Thực chiến: 2 Kịch bản trên Vách đá 30m (Cùng một hoàn cảnh)

* **Kịch bản A (Phi lý — Không có khả năng bay):** Người chơi gõ: *"Tôi dang rộng hai tay nhảy xuống vực và bay vút qua hẻm núi."*
  * **Stage 2 Guard:** Thiếu tag `LOCOMOTION:FLIGHT`, không có Mana propulsion trong ý định -> `IMPOSSIBLE_HARD_FAIL` (`T2`).
  * **Stage 4 Commit:** `body_integrity: 92 -> 4`, thêm vết thương `CRITICAL: shattered_legs, internal_hemorrhage`, chuyển vị trí `node_cliff_top -> node_gorge_floor`.
  * **Web UI Public Prose (`---PUBLIC---`, 100% Diegetic):** *"Gió hẻm núi rít qua tai khi ngươi lao khỏi mép đá. Đôi tay vung mạnh giữa khoảng không trống rỗng chẳng níu nổi lấy một tấc khí trời. Mặt đá sắc lạnh dưới đáy vực đón lấy thân xác ngươi bằng một tiếng rắc khô khốc; cơn đau trắng xóa xé toạc hai ống chân, mùi máu tanh nồng tràn lên cổ họng khi bóng tối dần khép lại quanh tầm nhìn."*
* **Kịch bản B (Sáng tạo từ `AX-02` Mana Particle Mechanics):** Người chơi gõ: *"Tôi nhảy sang bờ bên kia, ngay lúc rơi xuống tôi dồn hết Mana ra hai lòng bàn chân để tạo luồng đẩy ngược hãm đà rơi!"*
  * **Stage 2 + On-Demand Reasoning (`verify_conservation`):** Nhân vật có `core_density = 35 > ambient = 4` ($\Delta D = 31$), `mana_reserve = 60`, `channel_tolerance = 18 MP/s`. Cần `F_emit = 32 MP/s` trong 1.5s (`OverloadRatio = 0.78`) -> đủ lực hãm 70% vận tốc chạm đất, nhưng gây phản chấn nhiệt nội mạch (`ruptured_channels`).
  * **CSPRNG (`DESPERATE / LIMITED`):** Roll ra `PARTIAL_SUCCESS`.
  * **Stage 4 Commit:** `mana_reserve: 60 -> 12`, `body_integrity: 92 -> 54`, vết thương `MODERATE: sprained_ankle`, `SEVERE: burned_foot_channels`, ghi nhận `precedent_registry` (`slug: "mana-jet-emergency-braking"`).
  * **Web UI 90/10 Split Output (100% Diegetic):**
    * *`---PUBLIC---` (stream tới mọi người chơi đang đứng tại vực ở `room_seq` hiện tại):* *"Ngay trước khi mặt đá nghiền nát thân mình, một luồng khí sáng xanh đục phụt mạnh dưới hai gót chân kẻ rơi xuống, đẩy bật thân xác y chững lại giữa không trung trong tích tắc rồi lăn lộn trên lớp sỏi lạnh đáy vực. Bụi đá tan dần để lộ một bóng người thở dốc, cổ chân sưng vù nhưng vẫn còn sống."*
    * *`---PRIVATE:<actor_id>---` (chỉ gửi riêng WebSocket của người nhảy):* *"Mạch dẫn dưới hai lòng bàn chân ngươi lập tức rát bỏng như bị sắt nung xé toạc, máu rỉ ra nơi khóe môi và lồng ngực trống rỗng cạn kiệt linh lực."*
    * *`---PRIVATE:<high_mana_sense_observer_id>---` (chỉ gửi cho đồng đội có cảm nhận Mana cao đang đứng quan sát):* *"Làn sóng áp suất hạt Mana đột ngột bị nén cực độ rồi xả vỡ nát dưới gót giày y — một cách ép mạch thô bạo nhưng thoát chết trong gang tấc."*

### 4.3 Hợp đồng 100% Pure Diegetic Prose & Sổ Kiểm toán Bất biến (`verdict_audit_log`)

#### Quy tắc Cấm Rò rỉ Số học (Zero-Number-Leak Contract):
Stage 5 Narrator nhận một `DiegeticTelemetryPacket` đã được tầng code chuyển đổi từ số học sang **mô tả định tính sinh lý** trước khi đưa vào prompt (tránh việc LLM vô tình lặp lại số nguyên):

| Chỉ số Ẩn (PostgreSQL) | Dải Giá trị | Tín hiệu Định tính đưa vào Narrator (Diegetic Signal) |
| :--- | :--- | :--- |
| `mana_reserve / mana_max` | `>75%` / `30–75%` / `10–30%` / `<10%` | Lõi khí sung mãn / Dòng chảy dịu bớt / Hơi thở khô khốc, đầu ngón tay tê lạnh / Lõi cạn kiệt, hoa mắt ù tai |
| `OverloadRatio` (`AX-02`) | `0` / `0.1–0.4` / `>0.6` | Kinh mạch ổn định / Mạch máu nóng ran, mùi khét nhẹ / Đau như kim châm lửa đốt, máu rỉ khóe môi |
| `body_integrity` | `>80` / `40–80` / `15–40` / `<15` | Lành lặn / Rỉ máu, cử động nặng nề / Loạng choạng, tầm nhìn thu hẹp / Hấp hối, mất dần ý thức |
| `npc_player_relations.trust_score` | `-100..+100` | Biểu lộ qua ánh mắt, khoảng cách đứng, giọng điệu, việc đặt tay lên chuôi dao — tuyệt đối không ghi *"Trust +5"* |

* **Post-Render Linter (Regex Guard trên luồng stream / trước khi lưu & đẩy qua WebSocket):** Chặn hoặc tự động viết lại nếu văn bản đầu ra chứa các mẫu meta-game: `/\b(HP|MP|DC|XP|ATK|DEF|roll(ed)?|crit(ical)?|d20|2d6|level\s*\d+|\+\d+\s*(dmg|damage|trust|mana)|position:\s*(risky|desperate))\b/i`.
* **Sổ Kiểm toán Bất biến (`verdict_audit_log`):** Dù người chơi chỉ thấy văn xuôi thuần túy, **100% phán quyết** đều ghi đầy đủ bản ghi JSON bất biến vào PostgreSQL (`room_id`, `actor_ids`, `lane`, `intent_json`, `conservation_check`, `position`, `effect`, `csprng_roll`, `state_diff_patch`, `prose_output`, `model_id`, `thinking_tokens`, `latency_ms`). Điều này giúp đội ngũ phát triển và GM điều tra khiếu nại công bằng, phát hiện lạm dụng prompt injection và chạy kiểm định hồi quy (*Golden Eval Suite*).

#### 4.3.1 Hợp đồng Stage 5 Narrator: Luồng 90/10 Shared Public Stream + Targeted Private Perception Cues (D3, D9)

Để giải quyết triệt để bài toán **Sương mù Chiến tranh nhiều người chơi (Multiplayer Fog of War)** và **Cảm nhận Bất đối xứng (Asymmetric Perception)** mà **KHÔNG nhân chi phí LLM theo số lượng người chơi trong phòng** (10 người trong hội quán vẫn chỉ tốn **1 cuộc gọi Stage 5 Narrator duy nhất**), Narrator xuất văn bản theo định dạng phân đoạn có ký hiệu ngăn cách:

```text
---PUBLIC---
[Khoảng ~90% nội dung: khung cảnh khách quan mà MỌI player đang có mặt tại room_seq nhìn/nghe thấy.
Stream live từng token ngay lập tức (<1s TTFT) tới mọi WebSocket trong `present_player_ids`.]
---PRIVATE:<player_id_1>---
[Khoảng ~10% nội dung: cảm giác nội mạch riêng của player_id_1 (bỏng kinh mạch, cạn Mana, vết thương nhói đau, hoặc nội dung câu thì thầm riêng).]
---PRIVATE:<player_id_2>---
[Gợi ý nhận thức riêng của player_id_2 (ví dụ: người có `core_density` / giác quan cao cảm nhận luồng hạt Mana tụ lại trước khi phép nổ, hoặc phát hiện bóng người rình rập).]
---END---
```

```typescript
/**
 * Hợp đồng đầu vào/đầu ra của Stage 5 Read-Only Streaming Narrator
 * để RoomActor + WebSocketSpaAdapter phân luồng chính xác theo từng socket.
 */
export interface NarratorDeliveryEnvelope {
  roomId: string;
  roomSeq: number;                  // Số thứ tự sự kiện đơn điệu của phòng
  presentPlayerIds: string[];       // Chỉ những player đang có mặt (joined_seq <= roomSeq)
  publicProse: string;              // Stream live tới presentPlayerIds -> lưu 1 bản tham chiếu
  privateCues: Record<string, string>; // Map<playerId, diegeticCue> -> chỉ đẩy tới đúng WebSocket của playerId
}
```

**4 Quy tắc Cách ly Thị giác & Cảm nhận Bắt buộc (Enforced by `RoomActor` & `WebSocketSpaAdapter`):**
1. **Tách luồng theo Thời gian thực trên Wire (`<1s` TTFT):** Trình phân tích luồng (*Streaming Delimiter Parser*) đẩy ngay các token sau `---PUBLIC---` ra toàn bộ socket thuộc `presentPlayerIds`. Ngay khoảnh khắc gặp tiền tố `---PRIVATE:<player_id>---`, bộ phát **ngắt ngay** đường phát chung của phòng và chuyển hướng token riêng tới duy nhất socket của `<player_id>` (đồng thời áp Regex Linter chống rò rỉ số học).
2. **Ma trận Cảm nhận Bất đối xứng (Whispers, Stealth, High Mana-Sense):**
   * *Trạng thái nội mạch (`AX-02` / `AX-03`):* Bỏng kinh mạch, cạn `mana_reserve`, mức `toxicity_load` chỉ xuất trong `---PRIVATE:<actor_id>---`. Người xung quanh chỉ thấy biểu hiện bên ngoài (sắc mặt tái nhợt, mùi khét, máu khóe môi) trong `---PUBLIC---`.
   * *Thì thầm / Trò chuyện góc khuất (Sub-Room Whispers):* Nếu Player 1 và Player 2 thì thầm trong góc tối hội quán, `---PUBLIC---` chỉ mô tả hai bóng người ghé sát trao đổi nhỏ tiếng (hoặc không nhắc tới đối với người ở xa); nội dung lời thì thầm chỉ nằm trong `---PRIVATE:<player_1>---`, `---PRIVATE:<player_2>---` (và bất kỳ kẻ nghe lén ẩn thân nào vượt qua kiểm tra `roll_csprng`).
   * *Ẩn thân & Giác quan Mana Cao (Stealth & High Mana-Sense):* Nhân vật đang ẩn thân thành công bị loại khỏi `---PUBLIC---`; chỉ những người chơi có nhãn giác quan phù hợp hoặc đạt ngưỡng `core_density` mới nhận được gợi ý tinh tế trong `---PRIVATE:<observer_id>---` (ví dụ: *"Hơi thở của một kẻ thứ ba khẽ đứt quãng sau cột gỗ"* hoặc *"Không khí quanh bàn tay gã kia vừa mỏng đi bất thường như đang rút hạt Mana vào lõi"*).
3. **Sương mù Chiến tranh theo Thời gian (Temporal Fog of War cho Người đến sau):** Khi **Player 3** bước vào hội quán tại `room_seq = 43` (ngay sau khi Player 1 & Player 2 vừa xong lượt tại `room_seq = 42`), Player 3 **TUYỆT ĐỐI KHÔNG** nhận được bất kỳ dòng lịch sử hay `privateCues` nào của `room_seq <= 42`. Thay vào đó, hệ thống trả về **Room Entry Snapshot** (`01-world-lod-and-simulation.md`) phản ánh duy nhất hiện trạng vật lý hiện hữu (vết cháy xém, mùi rượu đổ, những nhân vật hiện đang hiện diện công khai).
4. **Lưu trữ Bền vững theo Người chơi (`player_chronicle_entries`):** Mọi tham chiếu `publicProse` (khi `joined_seq <= roomSeq`) và `privateCues[playerId]` được ghi riêng cho từng người chơi vào bảng `player_chronicle_entries` (`03-architecture-data-and-webui.md`). Khi người chơi tải lại trang (F5) hoặc kết nối lại WebSocket, giao diện chỉ phục hồi đúng dòng biên niên sử chủ quan mà nhân vật đó thực sự đã trải qua.

### 4.4 `StateDiffPatch` Whitelist Validator & Tường lửa Chống Injection

```typescript
export type VerdictLane =
  | "LANE_A_DETERMINISTIC"
  | "LANE_B_SOCIAL"
  | "LANE_C_NEURO_SYMBOLIC";

/**
 * Danh sách Opcode CHUẨN DUY NHẤT mà Verdict Engine được phép đề xuất.
 * KHÔNG có MINT_CURRENCY, KHÔNG có CREATE_PERMANENT_ITEM, KHÔNG có APPEND_NPC_PUBLIC_MEMORY.
 * (Ký ức công khai của NPC chỉ được cập nhật qua EMIT_WORLD_EVENT / canonical_facts đã kiểm định.)
 */
export type StateDiffOp =
  | { op: "MODIFY_BODY_INTEGRITY"; targetId: string; delta: number; wound?: WoundRecord }
  | { op: "MODIFY_MANA_RESERVE"; actorId: string; delta: number }
  | { op: "MODIFY_STAMINA"; actorId: string; delta: number }
  | { op: "MODIFY_TOXICITY"; targetId: string; delta: number; venomTag?: string }
  | { op: "APPLY_STATUS"; targetId: string; statusTag: string; durationSec: number }
  | { op: "REMOVE_STATUS"; targetId: string; statusTag: string }
  | { op: "CONSUME_ITEM"; actorId: string; itemId: string; quantity: number }
  | { op: "TRANSFER_STANDARD_ITEM"; fromEntityId: string; toEntityId: string; itemId: string; quantity: number }
  | { op: "DAMAGE_PROP"; roomId: string; propId: string; severity: "MINOR" | "BROKEN" | "DESTROYED" }
  | { op: "SET_PROP_TAG"; roomId: string; propId: string; addTags?: string[]; removeTags?: string[] }
  | { op: "SET_ROOM_AMBIENT_FLAG"; roomId: string; flag: string; enabled: boolean; ttlSec?: number }
  | { op: "SPAWN_EPHEMERAL_PROP"; roomId: string; name: string; tags: string[]; ttlSec: number }
  | { op: "MOVE_ENTITY_LOCAL"; entityId: string; toRoomId: string }
  | {
      op: "MODIFY_NPC_RELATION";
      npcId: string;
      playerId: string;
      trustDelta?: number;
      fearDelta?: number;
      respectDelta?: number;
      privateMemory?: { summary: string; salience: number };
    }
  | { op: "KILL_NPC"; npcId: string; killerEntityId: string; causeSummary: string }
  | { op: "PROPOSE_PLAYER_NODE"; parentNodeId: string; founderPlayerId: string; factionId?: string; nodeSpecJson: Record<string, unknown> }
  | { op: "CLAIM_MANIFESTED_UNIQUE"; uniqueId: string; roomId: string; actorId: string; expectedVersion: number } // Chỉ CAS đối với 1-of-1 đã MANIFESTED_WORLD trong phòng, KHÔNG BAO GIỜ tự đúc mới!
  | { op: "EMIT_WORLD_EVENT"; eventType: "NPC_DEFEATED" | "CONTAINER_OPENED" | "STRUCTURE_DAMAGED" | "CRIME_WITNESSED" | "PRECEDENT_DISCOVERED"; payload: Record<string, unknown> };

export interface StateDiffPatch {
  turnId: string;
  roomId: string;
  lane: VerdictLane;
  ops: StateDiffOp[];
}
```

#### 5 Lớp Kiểm định Bắt buộc của `StateDiffPatch Validator`:
1. **Lane Opcode Ceiling:** `LANE_B_SOCIAL` chỉ được phép phát duy nhất `MODIFY_NPC_RELATION` (kẹp `±5` trên `trustDelta`/`fearDelta`/`respectDelta` + `privateMemory` cô lập). Mọi opcode khác bị hủy lập tức.
2. **Room-Scope Firewall:** Mọi `targetId`, `propId`, `npcId`, `uniqueId` phải đang hiện diện trong `roomId` của phiên hiện tại; `MOVE_ENTITY_LOCAL` chỉ cho phép đích đến nằm trong `world_edges` liền kề đã mở khóa; `CLAIM_MANIFESTED_UNIQUE` chỉ kích hoạt CAS trên bản ghi `world_uniques` có `state = 'MANIFESTED_WORLD'` và `manifested_node_id = roomId` (không bao giờ tự đúc 1-of-1 từ hư không).
3. **Magnitude & Outcome Clamps:** Biên độ sát thương (`MODIFY_BODY_INTEGRITY`) bị kẹp cứng theo `OutcomeTier`, `Position`, `Effect` và giới hạn năng lượng từ `verify_conservation`. Một LLM bị jailbreak cũng không thể xuất `delta: -9999` hay hồi máu vô hạn (`delta: +500`).
4. **Economic & Mutability Firewall:**
   * Vàng (`currency_copper`) và vật phẩm vĩnh viễn **chỉ** sinh ra khi `EMIT_WORLD_EVENT` (`NPC_DEFEATED`, `CONTAINER_OPENED`) kích hoạt **Deterministic Loot Service** chạy ngoài Verdict Engine.
   * Kiểm tra `mutability_zone_enum` (`'CORE_HUB' | 'CIVILIZED_FRONTIER' | 'LAWLESS_WILDERNESS'`, D5): Mọi `DAMAGE_PROP`, `KILL_NPC` hoặc PvP `MODIFY_BODY_INTEGRITY` không đồng thuận trong `Core Hub` (`mutability_zone = 'CORE_HUB'`) bị chặn cứng và tự động kích hoạt phản ứng lính gác chết người (`EMIT_WORLD_EVENT: CRIME_WITNESSED`).
5. **Chống Indirect Prompt Injection (CaMeL Data Boundary):**
   * Mọi chuỗi văn bản do người chơi sáng tác (tên vật phẩm khắc chữ, biển hiệu quán, lời nhắn, tiểu sử) được gắn cờ `UNTRUSTED_DATA` và **tước bỏ hoàn toàn** khỏi đầu vào của Call 1 (Intent) và Adjudicator (chỉ giữ lại nhãn cơ học như `prop_sign_09: ["wood", "flammable", "inscribed"]`). Chúng chỉ xuất hiện ở Stage 5 Read-Only Narrator trong thẻ `<untrusted_ugc nonce="...">`, nơi không có bất kỳ quyền sửa trạng thái nào.

---

## 5. Năng lực Độc bản 1-of-1 — "Ngoại lệ Tiên đề Cục bộ" & Đúc DSL Động (D10 & D11)

### 5.1 Triết lý Thiết kế: Horizontal Rule-Benders (Ngoại lệ Tiên đề Cục bộ)

Thay vì tạo ra những vũ khí cộng "+500% sát thương" phá vỡ cân bằng PvE/PvP, mỗi năng lực 1-of-1 trong Project Openworld là một **Localized Axiom Exception** — một vết nứt duy nhất trên toàn thế giới cho phép người sở hữu **bẻ cong đúng một quy luật của `world_axioms` trong phạm vi cục bộ, kèm cái giá và điểm yếu phản khắc bắt buộc**:

* **Ví dụ 1 — *Nghịch Chuyển Tĩnh Mạch (Vein-Inverter)* (Ngoại lệ của `AX-02`):**
  * *Ngoại lệ:* Tạm thời đảo ngược chiều gradient mật độ Mana trong 1 phòng — cho phép người mang hút cưỡng bức luồng hạt Mana đang phóng tới hoặc làm nghẽn mạch dẫn đối thủ ở vùng có mật độ Mana cao.
  * *Điểm yếu bắt buộc:* Mọi chất lỏng chứa bạc nguyên chất hoặc vết thương hở đang chảy máu lập tức phá vỡ đảo cực, gây phản chấn ngược lên chính người thi triển.
* **Ví dụ 2 — *Khế Ước Tro Tàn (Ashen Sovereign's Oath)* (Ngoại lệ của `AX-06`):**
  * *Ngoại lệ:* Cho phép trói buộc một lời thề bằng máu giữa hai thực thể sống (hoặc ép một xác chết mới tử vong dưới 10 phút thốt ra **đúng 3 câu sự thật không thể nói dối**).
  * *Điểm yếu bắt buộc:* Người sở hữu không thể tự nói dối khi đang cầm ấn tín; phá vỡ lời thề của chính mình gây hoại tử tức thì (`body_integrity -45`).

### 5.2 Pipeline Đúc Năng lực 1-of-1 Động 100% bằng LLM (Dynamic DSL Forging — D10)

Mọi 1-of-1 được sinh động theo bối cảnh vùng đất, Boss hoặc sự kiện thế giới khi xuất hiện lần đầu, đi qua 5 cổng kiểm định nghiêm ngặt trước khi được đúc vào bảng `world_uniques`:

```mermaid
flowchart LR
    TRIG["Worldgen / Boss / Faction Discovery Trigger"] --> FORGE["1. Forger LLM (Strong Tier + Lore Context)"]
    FORGE --> CARD["Two-Layer Ability Card JSON (DSL Kernel + Semantic Lore)"]
    CARD --> LINT["2. Static DSL Linter (AST, No Loops, Mandatory Weakness)"]
    LINT -->|"Fail"| RETRY["Structured Error Feedback -> Regenerate (max 3 retries)"]
    RETRY --> FORGE
    LINT -->|"Pass"| BUDGET["3. Deterministic Power-Budget Engine (<= 150 pts)"]
    BUDGET -->|"Over Budget"| RETRY
    BUDGET -->|"Pass"| DRY["4. Sandbox Dry-Run Simulator (Mock State + Conservation Check)"]
    DRY -->|"Fail"| RETRY
    DRY -->|"Pass"| MINT["5. ACID Mint into PostgreSQL world_uniques + unique_lineage_ledger"]
```

### 5.3 Lược đồ Two-Layer Ability Card & Ngữ pháp DSL An toàn

Ngữ pháp DSL **không có vòng lặp (`while`/`for`), không có đệ quy, không truy cập biến toàn cục**, chỉ cho phép tối đa `1` Trigger, `<= 4` Primitive Ops và **bắt buộc** `>= 1` Counterplay Weakness xác thực:

```typescript
export type DslTriggerType =
  | "ACTIVE_INTENT"        // Kích hoạt chủ động qua hành động chat tự nhiên
  | "REACTIVE_ON_TARGETED" // Phản ứng khi bị tấn công / nhắm phép trong phòng
  | "PASSIVE_CONDITION"    // Hiệu ứng điều kiện (e.g., khi ở trong bóng tối / khi có xác chết)
  | "RITUAL_BOUND";        // Cần vật dẫn/nghi thức thời gian thực

export type DslPrimitiveOp =
  | { op: "INVERT_MANA_GRADIENT"; scope: "SELF" | "CURRENT_ROOM"; durationTurns: number }
  | { op: "ABSORB_TAG_TO_SHIELD"; sourceTag: string; maxSources: number; shieldPerSource: number; durationTurns: number }
  | { op: "COMPEL_CORPSE_TRUTH"; maxAgeMinutes: number; maxQuestions: number }
  | { op: "BIND_BLOOD_OATH"; breachPenaltyIntegrity: number; durationDays: number }
  | { op: "SHIFT_POSITION_DIAL"; steps: 1; conditionTag: string }
  | { op: "SHIFT_EFFECT_DIAL"; steps: 1; conditionTag: string }
  | { op: "APPLY_LOCAL_STATUS"; target: "SINGLE" | "ENEMIES_IN_ROOM"; statusTag: string; durationTurns: number }
  | { op: "LOCAL_PHASE_STEP"; maxDistanceMeters: number; requiresShadowOrTag: string }
  | { op: "SILENCE_AXIOM_LOCAL"; axiomRef: "AX-02" | "AX-04" | "AX-06"; radiusMeters: number; durationTurns: number };

export interface TwoLayerUniqueAbilityCard {
  slug: string;
  name: string;
  axiomExceptionRef: string;     // Tiên đề bị bẻ cong cục bộ (e.g., "AX-02")
  mechanicalKernel: {
    grantedCapabilities: string[]; // Mở khóa Stage 2 Capability Guard! e.g. ["AXIOM_EX:INVERT_GRADIENT"]
    trigger: DslTriggerType;
    primitives: DslPrimitiveOp[];  // Tối đa 4 ops
    hardLimits: {
      cooldownSeconds: number;     // Tối thiểu 60s cho Active, 3600s cho Ritual
      manaCost: number;
      bodyIntegrityCost?: number;  // Tùy chọn hy sinh máu (Dark Fantasy)
      maxScope: "SELF" | "SINGLE_TARGET" | "CURRENT_ROOM"; // Cấm GLOBAL / ZONE
      usesPerRealDay: number;      // Giới hạn sử dụng/ngày thực (1..12)
    };
    mandatoryWeakness: {
      counterplayTags: string[];   // e.g., ["silver", "running_water", "holy_ground", "open_bleeding"]
      mechanicalPenaltyOp: "CANCEL_EFFECT" | "REFLECT_BACKLASH_25" | "DISABLE_FOR_3_TURNS";
      diegeticTell: string;        // Dấu hiệu hữu hình để đối thủ thông minh quan sát và khắc chế!
    };
  };
  semanticLayer: {
    originLore: string;
    verdictRulingGuidance: string; // Phạm vi suy diễn cho Adjudicator trong tình huống sáng tạo
    forbiddenExtrapolations: string[]; // Ranh giới cứng không được vượt qua
  };
}
```

### 5.4 Động cơ Ngân sách Sức mạnh (Deterministic Power-Budget Engine `<= 150 pts`)

LLM **tuyệt đối không tự chấm điểm cân bằng**. Code tính tổng điểm `PowerBudgetScore` theo công thức:

$$\text{TotalScore} = \left( \sum_{i} \text{BaseCost}(\text{Primitive}_i) + 15 \cdot |\text{GrantedCapabilities}| \right) \times M_{\text{scope}} \times M_{\text{cooldown}} - \text{Credit}(\text{Weakness} + \text{Cost})$$

| Thành phần | Quy tắc Tính điểm Xác định |
| :--- | :--- |
| **Base Cost theo Primitive** | `SHIFT_POSITION/EFFECT_DIAL (+1)`: `35 pts` · `LOCAL_PHASE_STEP`: `40 pts` · `COMPEL_CORPSE_TRUTH`: `30 pts` · `BIND_BLOOD_OATH`: `45 pts` · `INVERT_MANA_GRADIENT`: `55 pts` · `SILENCE_AXIOM_LOCAL`: `65 pts` · `APPLY_LOCAL_STATUS`: `20 pts/turn`. |
| **Hệ số Phạm vi ($M_{\text{scope}}$)** | `SELF`: `1.0x` · `SINGLE_TARGET`: `1.2x` · `CURRENT_ROOM`: `1.65x`. *(Mọi scope lớn hơn phòng bị Linter từ chối tức thì).* |
| **Hệ số Hồi chiêu ($M_{\text{cooldown}}$)** | `cooldown >= 3600s` (1h): `0.8x` · `300–3599s`: `1.0x` · `60–299s`: `1.35x`. |
| **Điểm khấu trừ Rủi ro (Drawback Credit)** | Hy sinh `bodyIntegrityCost >= 10`: `-15 pts` · Điểm yếu phổ biến (`water`, `iron`, `fire`, `bleeding`): `-25 pts` · Điểm yếu hiếm (`silver`, `holy_ground`): `-15 pts` · Tối đa khấu trừ `-40 pts`. |
| **Trần Phê duyệt (Ceiling)** | Kỹ năng thường/hiếm `<= 100 pts`. **Năng lực 1-of-1: `90 <= TotalScore <= 150 pts`** (chặn cả năng lực quá yếu vô dụng lẫn quá bá đạo phá game). |

### 5.5 Static DSL Linter & Sandbox Dry-Run Simulator

1. **Static DSL Linter (chạy `<5ms`):**
   * Từ chối nếu `primitives.length === 0` hoặc `> 4`.
   * Từ chối nếu `mandatoryWeakness.counterplayTags` rỗng hoặc chứa tag không có trong từ điển vật lý chuẩn (chặn LLM bịa điểm yếu vô nghĩa kiểu *"chỉ yếu trước sao băng rơi vào ngày rằm"*).
   * Từ chối bằng bộ từ khóa cấm trên `semanticLayer.verdictRulingGuidance` nếu nhắc tới: `ignore cooldown`, `infinite`, `permanent stat`, `create gold`, `resurrect fully`, `affect offline`, `kill instantly`, `global`.
2. **Sandbox Dry-Run Simulator (chạy `<20ms`):**
   * Dựng một `MockRoomState` (1 chủ sở hữu, 1 kẻ địch thường, 1 Boss, 1 đồ vật môi trường) và thực thi `mechanicalKernel` qua đúng bộ `StateDiffPatch Validator`.
   * Xác minh 3 điều kiện: (a) Không phát sinh exception hay timeout; (b) Không thể hạ gục Boss 100% `body_integrity` trong 1 lượt; (c) Khi kích hoạt `mandatoryWeakness.counterplayTags` trên `MockRoomState`, hình phạt phản khắc kích hoạt chính xác 100%.

### 5.6 Đăng bộ Độc bản Toàn cục & Cấp phát Nguyên tử (`world_uniques` & `unique_lineage_ledger`)

Tính duy nhất 1-of-1 được bảo vệ ở **tầng lược đồ cơ sở dữ liệu ACID (PostgreSQL)** — không bao giờ lưu bản sao độc lập trong hành trang JSON của người chơi (hành trang của người chơi chỉ *truy vấn/chiếu* từ `world_uniques WHERE owner_player_id = $playerId`):

* **Vòng đời Trạng thái (`unique_state_enum` khớp 100% với DDL ở `03`):**
  * `FORGING_SANDBOX` (đang chạy Linter/Power-Budget/Dry-Run) -> `UNMANIFESTED_POOL` (đã đúc hợp lệ, chờ kích hoạt) -> `MANIFESTED_WORLD` (gắn với `manifested_node_id` / Boss / hầm ngục) -> `ATTUNED` (gắn với duy nhất 1 `owner_player_id`) -> `DORMANT_GRACE` (giai đoạn cảnh báo 7 ngày trước hạn ngủ đông) -> `RECLAIMED_SEEDING` (thu hồi & tái gieo vào `MANIFESTED_WORLD`).
* **Chống Race Condition (2 người chơi chạm vào di vật cùng 1 mili-giây qua opcode `CLAIM_MANIFESTED_UNIQUE`):**
  ```sql
  BEGIN;
  UPDATE world_uniques
  SET state = 'ATTUNED',
      owner_player_id = $1,
      manifested_node_id = NULL,
      last_active_at = NOW(),
      version = version + 1
  WHERE unique_id = $2
    AND state = 'MANIFESTED_WORLD'
    AND manifested_node_id = $3
    AND version = $4
  RETURNING *;
  -- Nếu 0 dòng trả về -> người khác đã giành được trước vài mili-giây; ROLLBACK và mô tả cảnh hụt tay!
  -- Nếu 1 dòng trả về -> INSERT vào unique_lineage_ledger ('CLAIMED'), COMMIT.
  COMMIT;
  ```
* **Chống Đúp khi Rút từ Bể Chờ (Boss Drop):** Dùng `SELECT unique_id FROM world_uniques WHERE state = 'UNMANIFESTED_POOL' ORDER BY random() LIMIT 1 FOR UPDATE SKIP LOCKED;` trong cùng transaction trước khi chuyển trạng thái sang `MANIFESTED_WORLD` (và gán `manifested_node_id`).
* **Chỉ mục Chống Đầu cơ:** Áp dụng `UNIQUE` index từng phần trên `(owner_player_id) WHERE owner_player_id IS NOT NULL` (mỗi nhân vật tại một thời điểm chỉ có thể đồng bộ tối đa **1 năng lực 1-of-1**; nếu tìm thấy cái thứ hai, phải chọn giữ cái cũ hoặc từ bỏ/trao lại cho đồng minh phe phái).

### 5.7 Chính sách Sở hữu Dài hạn & Van An toàn Ngủ đông (D11)

Phù hợp với trọng tâm **Worldbuilding + PvE + Chính trị Phe phái** (PvP chỉ là thứ yếu theo vùng):

1. **Sở hữu Dài hạn / Vĩnh viễn (KHÔNG ép Decay ngắn hạn, KHÔNG ép PvP Beacon):**
   * Người chơi tìm ra hoặc đúc thành công một 1-of-1 được toàn quyền sở hữu lâu dài để xây dựng bản sắc nhân vật, lãnh đạo phe phái và mở ra các nhánh cốt truyện PvE độc nhất.
   * Không có đồng hồ đếm ngược 48 giờ ép phải chém giết liên tục, không tự động phát sóng tọa độ đỏ lên bản đồ toàn server để bị hội đồng gank.
   * Tin đồn về năng lực 1-of-1 chỉ lan truyền **một cách hữu cơ và diegetic** khi người chơi thực sự sử dụng nó trước nhân chứng NPC/người chơi (qua hàng đợi lan truyền tin đồn của tài liệu `01-world-lod-and-simulation.md`).
2. **Van An toàn Ngủ đông 30–60 Ngày (Dormancy Safety Valve):**
   * Để tránh việc một 1-of-1 bị "chết cứng" vĩnh viễn trên tài khoản bỏ game, tiến trình Chronicle Tick nền (0 LLM) kiểm tra `NOW() - last_active_at` so với `dormancy_days` (`CHECK (dormancy_days BETWEEN 30 AND 60)`, mặc định **45 ngày** không đăng nhập).
   * **Cảnh báo lịch sự trước thu hồi (`DORMANT_GRACE`):** Ở mốc ngày `dormancy_days - 7`, bản ghi chuyển từ `ATTUNED` sang `DORMANT_GRACE` và hệ thống ghi một thông báo diegetic vào biên niên sử Web UI (`player_chronicle_entries`, kèm thông báo email/push tùy chọn nếu người chơi bật): *"Ấn ký cổ xưa trong huyết mạch của ngươi đang dần nguội lạnh..."* — chỉ cần đăng nhập và thực hiện 1 hành động thực tế là trạng thái quay lại `ATTUNED` và đồng hồ đặt lại về 0.
   * **Thu hồi An toàn (`RECLAIMED_SEEDING`) & Vinh danh *Former Bearer*:** Nếu vượt hạn mà vẫn bất động, 1-of-1 chuyển sang `RECLAIMED_SEEDING` (`owner_player_id = NULL`) để tái gieo vào một vùng đất mới/nhiệm vụ PvE huyền thoại (`MANIFESTED_WORLD`). Chủ cũ **không ra về tay trắng**: tên nhân vật được khắc vĩnh viễn vào `unique_lineage_ledger` (người sở hữu sau và các học giả NPC sẽ đọc được huyền thoại về chủ nhân tiền nhiệm) và nhận danh hiệu diegetic *"Cựu Chủ nhân"* (*Former Bearer Echo*).
3. **Các Kênh Chuyển giao Hữu cơ khác (Tùy chọn):**
   * **Chuyển giao Tự nguyện / Nghi thức Kế thừa Phe phái:** Thủ lĩnh phe phái có thể chủ động làm nghi thức truyền lại 1-of-1 cho người kế nhiệm (ghi vào `unique_lineage_ledger`, có thời gian hồi truyền giao chống lách luật qua lại liên tục).
   * **Rủi ro Vùng Hoang dã / Hiến tế PvE:** Nếu người chơi chủ động bước vào `Lawless Wilderness` (vùng PvP tự nguyện, D5) hoặc chấp nhận Khế ước Cứu thế với Boss/Phe phái, họ có thể tự nguyện đặt cược 1-of-1 trong các trận quyết đấu danh dự hoặc nghi thức thế giới.

---

## 6. Tóm tắt Hợp đồng Liên kết với Các Mô-đun Khác

* **Kết nối với `01-world-lod-and-simulation.md`:**
  * Đọc `world_nodes.ambient_mana_density` và `mutability_zone` cho `AX-02` và tường lửa bảo vệ Core Hub.
  * Đẩy `EMIT_WORLD_EVENT` (`NPC_DEFEATED`, `STRUCTURE_DAMAGED`, `PRECEDENT_DISCOVERED`) sang hàng đợi Lan truyền Tin đồn & Macro Chronicle Ticks.
* **Kết nối với `03-architecture-data-and-webui.md`:**
  * Thực thi bên trong `RoomActor` (hỗ trợ Adaptive Tick-Window Batching cho phòng nhiều người) và phát luồng `90/10` trực tiếp qua `WebSocketSpaAdapter`.
  * Sử dụng `LlmClient` (`SingleProviderLlmClient` ở Alpha -> `MultiProviderRouterLlmClient` ở v1+) và ghi đầy đủ vào các bảng PostgreSQL chuẩn (`players`, `player_hidden_physics`, `world_axioms`, `precedent_registry`, `world_uniques`, `unique_lineage_ledger`, `verdict_audit_log`, `player_chronicle_entries`).
* **Kết nối với `04-mvp-roadmap-and-evals.md`:**
  * Cung cấp bộ tiêu chí kiểm định cho *Golden Eval Suite*: chống prompt injection trực tiếp/gián tiếp, chống pseudoscience, bảo toàn Mana/kinh mạch `AX-02`, kiểm tra 0% rò rỉ số học trong Pure Diegetic Prose, kiểm tra Linter & Power-Budget `<= 150 pts`, và kiểm thử CAS chống đúp 1-of-1 đồng thời.
