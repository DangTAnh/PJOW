# Project Openworld (PJOW) — Master Executive Specification

> **Phiên bản:** v1.1 (Spec Freeze — Locked Decisions D1–D15, Rev 2: Web UI Pivot)  
> **Trạng thái:** Ready for v0.1 Closed Alpha Implementation  
> **Thể loại:** Gritty Dark Fantasy Text-Based MMORPG (AI-Native, Axiomatic Sandbox, Minimalist Pure-Chat Web UI SPA/PWA over WebSockets)

---

## 1. Tầm Nhìn Điều Hành & 5 Trụ Cột Thiết Kế (Executive Vision & Pillars)

**Project Openworld** là một text-based MMORPG thế giới mở mang tinh thần tự do sáng tạo như *Minecraft*, nhưng được xây dựng trên nền tảng **Thế giới Tiên đề (Game-as-an-Axiomatic-Harness)** và **Thế giới Sinh lười Phân cấp (Hierarchical Lazy LOD)**. Thay vì để LLM "chém gió tự do" dẫn đến hội chứng *AI fever dream* (quên canon, dễ bị godmode, nhân vật biến mất khỏi ngữ cảnh), toàn bộ thế giới vận hành trên nguyên lý bất di bất dịch:

> **"Deterministic Skeleton, Semantic Skin — Code sở hữu chân lý; LLM sở hữu ngữ nghĩa, suy luận tiên đề và văn phong."**

### 5 Trụ cột cốt lõi

1. **Gritty Dark Fantasy (M-Rated) & Hệ quả Khắc nghiệt (D2, D8):**  
   Thế giới nhuốm màu đen tối, thực tế và tàn nhẫn: ám sát, độc dược, tử linh thuật (necromancy), âm mưu chính trị phe phái và những đánh đổi đắt giá. Tuyệt đối cấm bạo lực tình dục hiển lộ và ngôn từ thù ghét. Mọi hành động ngu ngốc hoặc vượt quá giới hạn vật lý đều nhận **hệ quả ngay lập tức (Ruthless Immediate Consequences)** mà không có popup cảnh báo *"Bạn có chắc không?"*.
2. **Tự do Sáng tạo bị Ràng buộc bởi Tiên đề Vật lý (Axiomatic Harness — D14, D15):**  
   Người chơi có thể thử bất kỳ ý tưởng nào bằng ngôn ngữ tự nhiên (như dùng áp suất Mana Particle tạo lực đẩy tạm thời thay cho kỹ năng Bay). Tuy nhiên, mọi suy luận phải tuân thủ **Hiến pháp Tiên đề Bán-định lượng (`world_axioms`)** và lớp vật lý ẩn (`player_hidden_physics`) nhằm triệt tiêu triệt để trò lách luật giả-khoa-học (*pseudoscience exploits*). Các hiện tượng mới hợp lệ được đóng băng vĩnh viễn vào `precedent_registry` (Án lệ Thế giới) để bảo đảm tính nhất quán toàn server và ghi danh người khám phá.
3. **100% Pure Diegetic Prose trên Minimalist Pure-Chat Web UI với Fog of War theo Người chơi (D3, D3b, D8, D9):**  
   Ngay từ v0.1 Closed Alpha, người chơi trải nghiệm qua **Web UI tối giản (Vite + React + TS + WebSocket SPA/PWA)** với **100% khung chat ngôn ngữ tự nhiên** (không bắt buộc Slash Commands, không Action Pills, không thanh máu/HUD số liệu). Mọi phản hồi xuất ra là **văn xuôi nhập vai thuần túy (100% Pure Diegetic Prose)** streaming trực tiếp (`<1s` TTFT). Khác với Discord vốn làm lộ toàn bộ lịch sử kênh cho người vào sau, Web UI bảo đảm **Temporal Fog of War** (người đến sau không bao giờ thấy hội thoại/hành động trước khi bước vào phòng) và **phân tách tri giác 90/10** (90% bối cảnh chung + 10% cảm giác/manh mối riêng tư chỉ gửi đúng chủ nhân). Phía sau hậu trường, hệ thống vẫn ghi đầy đủ sổ cái cơ học bất biến (`verdict_audit_log`).
4. **Worldbuilding + PvE + Chính trị Phe phái làm Trọng tâm (D4, D5, D6, D11):**  
   Kiến trúc địa lý **"Elastic Hub & Frontier"** khởi đầu với 1 Quốc gia giàu chiều sâu (3–5 Vùng, 1–2 Thủ đô/Đô thị trung tâm đông đúc) để tránh bẫy *Ghost Town*, đồng thời mở khóa toàn bộ chiều sâu Lazy LOD (`L4–L6`) cho hẻm ngõ, hầm mộ, làng biên thùy và cứ điểm do bang hội tự dựng. Trọng tâm v1 là khám phá, PvE, lập phe phái, tranh đoạt ảnh hưởng và xây dựng thế giới; PvP là yếu tố thứ yếu, được phân vùng theo **Tiered Mutability Zones** (`CORE_HUB` -> `CIVILIZED_FRONTIER` -> `LAWLESS_WILDERNESS`).
5. **Kỹ năng Độc bản 1-of-1 ("Localized Axiom Exceptions" — D10, D11):**  
   Mỗi kỹ năng 1-of-1 duy nhất trên toàn thế giới đại diện cho một **ngoại lệ cục bộ có biên giới** đối với Tiên đề Thế giới, được rèn động 100% bằng **Dynamic LLM DSL Forging** qua bộ thẩm định Power-Budget (`90–150 pts`) + Static DSL Linter + Mandatory Counterplay Weakness + Sandbox Dry-Run trước khi đúc nguyên tử vào `world_uniques`. Người sở hữu giữ lâu dài/vĩnh viễn (không ép decay ngắn hạn, không gắn đèn hiệu ép PvP), chỉ áp dụng van an toàn **30–60 ngày không đăng nhập** để tránh khóa chết nội dung.

---

## 2. Kiến Trúc Tổng Thể Hệ Thống (System Architecture)

```mermaid
flowchart TD
    WebUI["Minimalist Pure-Chat Web UI (Vite + React + TS + WebSocket SPA/PWA)"] --> Transport["TransportAdapter (WebSocketSpaAdapter Primary / Extensible Gateways)"]
    FutureClients["Optional Future Mobile or Terminal Gateways"] -.-> Transport

    Transport --> Security["Stage 0: Input Guard + Prompt Guard 2 (max 512 tok) + Hidden Heuristic Router"]
    Security --> RoomActor["RoomActor (Adaptive Tick-Window: Solo FIFO / Contested 2.5-4.0s / room_seq Fog-of-War)"]

    RoomActor --> LaneA["Lane A: Deterministic Fast-Path ($0, under 20ms)"]
    RoomActor --> LaneB["Lane B: Safe Social Stream (MODIFY_NPC_RELATION Only)"]
    RoomActor --> LaneC["Lane C: Axiomatic Harness + On-Demand Reasoning"]

    LaneC --> Tools["HarnessToolRegistry (inspect_state, query_precedents, verify_conservation, roll_csprng, propose_state_diff, record_precedent)"]
    Tools --> LlmClient["LlmClient (Alpha: SingleProvider / v1+: MultiProvider + Open-Weight Fallback)"]

    LaneA --> Validator["Typed StateDiffPatch Validator + ACID Conservation Firewall"]
    LaneB --> Validator
    LaneC --> Validator

    Validator --> Postgres["PostgreSQL Core (ltree LOD, JSONB, pgvector, world_uniques CAS, verdict_audit_log, player_chronicle_entries)"]
    RoomActor <--> Redis["Redis (PubSub, materialize:{node_id} Locks, Tick Queues, Rate Limits)"]

    Postgres --> Narrator["Read-Only Pure Diegetic Narrator (90/10 Public Stream + Targeted Private Cues)"]
    Narrator --> Transport

    MacroTicker["Zero-LLM Macro Chronicle Ticker (1:1 Real-Time + Daily/Weekly Ticks)"] <--> Postgres
```

---

## 3. Sổ Quyết Định Kiến Trúc — Architecture Decision Records (ADRs D1–D15, Rev 2)

Toàn bộ đặc tả kỹ thuật tuân thủ tuyệt đối 15 quyết định đã khóa (**D1–D15**, cập nhật Rev 2: Web UI Pivot). Bảng dưới đây tổng hợp quyết định, lý do thiết kế và tài liệu chi tiết tương ứng.

| ADR | Hạng mục | Quyết định đã khóa (Locked Decision) | Lý do cốt lõi (Rationale) | Tài liệu chi tiết |
| :--- | :--- | :--- | :--- | :--- |
| **D1** | Phạm vi & Kinh doanh | **v0.1 Closed Alpha** (20–100 tester invite-only, self-funded/BYOK); kiến trúc sẵn từ ngày đầu cho **Public MMO** (Gated Free Trial + Flat Sub `$12–$15/tháng` + soft fair-use tiering). | Kiểm chứng fun-factor & cân bằng chi phí thực tế trước khi mở rộng; giữ COGS mục tiêu `$0.10–$0.16/player-hr` để sống khỏe ở mức `$12–$15/mo`. | [03-architecture-data-and-webui.md](docs/spec/03-architecture-data-and-webui.md), [04-mvp-roadmap-and-evals.md](docs/spec/04-mvp-roadmap-and-evals.md) |
| **D2** | Phân loại Nội dung & Tông màu | **Gritty Dark Fantasy (M-rated):** ám sát, độc dược, tử linh thuật, chính trị tàn nhẫn; cấm tuyệt đối bạo lực tình dục hiển lộ & thù ghét. | Tạo bản sắc thế giới khắc nghiệt có chiều sâu; đòi hỏi kiến trúc routing hỗ trợ open-weight fallback ở v1+ để tránh refusal giả. | [02-axiomatic-harness-verdict-and-1of1.md](docs/spec/02-axiomatic-harness-verdict-and-1of1.md), [03-architecture-data-and-webui.md](docs/spec/03-architecture-data-and-webui.md) |
| **D3 & D3b** | Client & Phương thức Nhập liệu *(Rev 2)* | **Custom Minimalist Web UI (SPA/PWA over WebSockets)** ngay từ v0.1 Alpha, **100% chat ngôn ngữ tự nhiên** (KHÔNG Slash Commands bắt buộc, KHÔNG Action Pills, KHÔNG thanh HP/HUD số liệu). Ẩn bộ định tuyến Stage-0 heuristic/nano phía backend + giữ `TransportAdapter` (`WebSocketSpaAdapter` làm chuẩn chính). | **Thay thế Discord Bot** vì Discord không thể cô lập **Temporal Fog of War** (khi Người chơi 3 bước vào sảnh hội sau Người chơi 1 & 2, họ sẽ thấy toàn bộ lịch sử kênh trước đó) và không thể trộn mượt 90% văn xuôi chung với 10% tri giác riêng tư/thì thầm theo từng cá nhân. | [03-architecture-data-and-webui.md](docs/spec/03-architecture-data-and-webui.md), [04-mvp-roadmap-and-evals.md](docs/spec/04-mvp-roadmap-and-evals.md) |
| **D4** | Cấu trúc Thế giới & Dòng thời gian | **Elastic "Hub & Frontier"**: 1 Quốc gia khởi đầu (3–5 Vùng, 1–2 Thủ đô trung tâm) + full Lazy LOD chiều dọc (`L4–L6`); mở rộng Quốc gia ngang theo dân số. 1 timeline chung + tùy chọn instance Boss Lair. | Chống bẫy *Ghost Town* ở giai đoạn đầu trong khi vẫn giữ cảm giác tự do khám phá vô tận ở cấp vi mô (`L4–L6`). | [01-world-lod-and-simulation.md](docs/spec/01-world-lod-and-simulation.md) |
| **D5** | PvP, Phá hủy & Tử vong NPC | **Tiered Mutability Zones** (`CORE_HUB` / `CIVILIZED_FRONTIER` / `LAWLESS_WILDERNESS`): Thủ đô bất khả xâm phạm -> Biên thùy phá hủy/tái thiết chậm -> Hoang dã vô luật. NPC chết vĩnh viễn + kế thừa (Apprentice/Heir); **Canon Quarantine** + cách ly trí nhớ NPC 3 lớp. | Bảo vệ tân thủ và ngăn đầu độc canon/trí nhớ NPC toàn server trong khi vẫn tạo sức nặng thật cho hành động ngoài biên thùy. | [01-world-lod-and-simulation.md](docs/spec/01-world-lod-and-simulation.md) |
| **D6** | 15 Phút Đầu, Giữ chân & Xây dựng | **Chính trị Phe phái & Guild State-Building** ngay từ đầu (lập phe, tranh giành làng/cứ điểm biên thùy, dựng POI vào `world_nodes`). Khởi đầu bằng Dark Fantasy origin hooks + hợp đồng/tin đồn phe phái dệt thẳng vào văn xuôi. | Giải bài toán *Blank-Canvas Paralysis* mà không cần UI nút bấm; biến sự phụ thuộc xã hội giữa người chơi thành động cơ giữ chân dài hạn. | [01-world-lod-and-simulation.md](docs/spec/01-world-lod-and-simulation.md), [04-mvp-roadmap-and-evals.md](docs/spec/04-mvp-roadmap-and-evals.md) |
| **D7** | Đồng hồ Thế giới & Mô phỏng Ngoại tuyến | **Đồng hồ 1:1 Thời gian thực** (hành trình, tin đồn lan theo đồ thị đường bộ, hẹn giờ công thành) + **Chronicle Ticks** định kỳ ngày/tuần có cảnh báo in-world. Off-screen mô phỏng 0-LLM + Lazy Catch-Up Synthesis khi có người quay lại. | Cho phép người chơi bận rộn tham gia chính trị công thành công bằng, đồng thời giữ chi phí mô phỏng vùng trống bằng `$0`. | [01-world-lod-and-simulation.md](docs/spec/01-world-lod-and-simulation.md) |
| **D8** | Cơ chế Phân xử, Độ nghiêm khắc & Văn phong | **Lightweight Tag + Blades-in-the-Dark Position/Effect + Material Chemistry**; **Ruthless Immediate Consequences**; **100% Pure Diegetic Prose** (0 số liệu lộ ra UI) + sổ cái `verdict_audit_log` bất biến trong Postgres. | Giữ độ nhập vai văn học tối đa trong khi vẫn đảm bảo phân xử có kỷ luật toán học, công bằng và kiểm toán được. | [02-axiomatic-harness-verdict-and-1of1.md](docs/spec/02-axiomatic-harness-verdict-and-1of1.md) |
| **D9** | Đồng thời theo Phòng, Streaming & Phân tách Tri giác *(Rev 2)* | **Adaptive `RoomActor`** (`SOLO_FIFO` tức thì -> `ADAPTIVE_BATCH` `2.5–4.0s` -> `TACTICAL_ROUND` `10–15s`). Qua WebSocket, Narrator **stream token trực tiếp (`<1s` TTFT)** theo mô hình **90/10 Shared-Scene + Private-Cue Split** gắn mốc `room_seq` và lưu biên niên sử cá nhân vào `player_chronicle_entries`. | 1 lượt gọi LLM duy nhất phục vụ cả phòng (không nhân chi phí theo số người chơi), stream mượt không dính giới hạn rate-limit như Discord, và bảo vệ tuyệt đối Temporal Fog of War khi F5/reconnect hoặc khi người mới bước vào phòng. | [02-axiomatic-harness-verdict-and-1of1.md](docs/spec/02-axiomatic-harness-verdict-and-1of1.md), [03-architecture-data-and-webui.md](docs/spec/03-architecture-data-and-webui.md) |
| **D10** | Sức mạnh 1-of-1 & Cơ chế Rèn | **Horizontal Rule-Benders ("Localized Axiom Exceptions")** + **100% Dynamic LLM DSL Forging từ v1**, kiểm định bắt buộc qua Power-Budget Engine (`90–150 pts`), Static DSL Linter, Mandatory Counterplay Weakness và Sandbox Dry-Run. | Tạo kỳ tích "độc nhất vô nhị" bẻ cong luật chơi theo chiều ngang mà không phá hủy cân bằng sát thương hay tạo vòng lặp vô hạn. | [02-axiomatic-harness-verdict-and-1of1.md](docs/spec/02-axiomatic-harness-verdict-and-1of1.md) |
| **D11** | Vòng đời 1-of-1 & Trọng tâm v1 | **Sở hữu Dài hạn / Vĩnh viễn** (KHÔNG decay ngắn hạn, KHÔNG ép PvP beacon). Chỉ có van an toàn **30–60 ngày không đăng nhập** (nhắc trước 7 ngày qua thông báo biên niên sử/email) để thu hồi/tái gieo. Trọng tâm v1: **Worldbuilding + PvE + Faction Politics** (PvP thứ yếu). | Tôn trọng trải nghiệm gắn bó lâu dài của người chơi PvE/RP nhưng vẫn xử lý dứt điểm bài toán "tài khoản nghỉ chơi ôm chết vật phẩm". | [02-axiomatic-harness-verdict-and-1of1.md](docs/spec/02-axiomatic-harness-verdict-and-1of1.md) |
| **D12** | Runtime, Frontend & Lưu trữ *(Rev 2)* | **TypeScript Full-Stack Monorepo:** Backend **Node 22+ / Bun** + Frontend **Minimalist Web SPA/PWA (Vite + React + TS + TailwindCSS + WebSocket)** chia sẻ schema Zod + **PostgreSQL 16+** (`ltree`, `JSONB`, `pgvector`, ACID `world_uniques` CAS + `SKIP LOCKED`) **+ Redis 7+** (PubSub, single-flight locks, room tick queues). | Một nguồn chân lý ACID duy nhất (không split-brain); monorepo TypeScript chia sẻ type giao thức WebSocket giữa server và client giảm lỗi tích hợp và triển khai nhanh cho Alpha lẫn Public MMO. | [03-architecture-data-and-webui.md](docs/spec/03-architecture-data-and-webui.md) |
| **D13** | LLM Routing & An toàn | **Single Provider** cho v0.1 Alpha (tiered fast/strong sau giao diện `LlmClient`, prompt caching 1-hr TTL cho luật gốc, kiểm soát reasoning budget); cắm thẳng **Multi-Provider + Open-Weight Dark-Fantasy Fallback (DeepSeek/Groq) + Llama Prompt Guard 2 / Omni-Moderation** ở v1+. | Giữ triển khai Alpha gọn nhẹ, tối đa hóa cache hit rate, nhưng không bị trói buộc nhà cung cấp hay kẹt kiểm duyệt ở bản thương mại. | [03-architecture-data-and-webui.md](docs/spec/03-architecture-data-and-webui.md) |
| **D14** | Tiên đề Thế giới & Sổ Án lệ | **Semi-Quantitative Axioms** (`AX-01`..`AX-07` trong `world_axioms`: Bảo toàn Năng lượng/Động lượng, Cơ học Hạt Mana, Sinh học/Vết thương, Hóa học Vật liệu, Độc/Tử linh) + lớp vật lý ẩn `player_hidden_physics` + **`precedent_registry`** đóng băng hiện tượng mới hợp lệ. | Đạt được sáng tạo sâu kiểu vật lý thực (emergent gameplay) mà không rơi vào hỗn loạn hay bị người chơi bịa vật lý lượng tử lách luật. | [02-axiomatic-harness-verdict-and-1of1.md](docs/spec/02-axiomatic-harness-verdict-and-1of1.md) |
| **D15** | Mô hình Thực thi Harness (Alpha -> North Star) | Một hợp đồng **`HarnessToolRegistry`** thống nhất ngay từ ngày đầu. **v0.1 Alpha:** Pre-Hydrated Hybrid Harness + On-Demand Reasoning (`0` tok cho thường quy; `500–1,500` tok + tối đa 1–2 vòng tool cho vật lý mới/1-of-1). **North Star (v1+):** Full Agentic ReAct Harness với 6 cơ chế tối ưu request. | Giữ độ trễ và chi phí cực thấp ở Alpha mà không phải đập đi xây lại lõi khi tiến hóa lên Agentic Harness đầy đủ. | [02-axiomatic-harness-verdict-and-1of1.md](docs/spec/02-axiomatic-harness-verdict-and-1of1.md), [04-mvp-roadmap-and-evals.md](docs/spec/04-mvp-roadmap-and-evals.md) |

---

## 4. Minh Họa Luồng Xử Lý Một Lượt Chơi Đầu-Cuối & Fog of War (End-to-End Turn Walkthrough)

Ví dụ dưới đây minh họa cách toàn bộ hệ thống phối hợp trong một tình huống **nhiều người chơi tranh chấp** tại một đại sảnh/tửu quán thuộc vùng **Civilized Frontier** (`L6` Room: *Quán Rượu Xương Khô*, nằm trong làng biên thùy *Tro Đỏ* `L4`), bao gồm cả cơ chế **90/10 Shared-Scene + Private-Cue Streaming** và **Temporal Fog of War** khi Người chơi thứ 3 bước vào ngay sau đó.

### Bối cảnh hiện tại trong PostgreSQL (`room_seq = 41`)
* **Vị trí:** `world_nodes` (`path = 'ashveil.grey_march.red_ash.dry_bone_tavern.main_hall'`, `mutability_zone = 'CIVILIZED_FRONTIER'`, `ambient_mana_density = 4.0` MP/cm³ — vùng biên thùy khô kiệt mana).
* **Trạng thái phòng:** Gác lửng gỗ mục cách nền 4m; một sát thủ thuộc phe *Hội Lưỡi Bạc* (`npcs`, `lod = 'ACTOR'`) đang giương nỏ tẩm độc nhắm từ trên gác; có đèn dầu treo gần cầu thang.
* **Người chơi 1 (`Kael`, đang có mặt tại phòng, `players.joined_room_seq = 12`):** Không có kỹ năng Bay (`LOCOMOTION:FLIGHT`), nhưng có thể chất luyện ma lực thuần thục (`player_hidden_physics`: `core_density = 35.0` MP/cm³, `mana_reserve = 64/80`, `channel_tolerance = 18.0` MP/s, `body_integrity = 95.0`).
* **Người chơi 2 (`Veyra`, đang có mặt tại phòng, `players.joined_room_seq = 18`):** Đứng gần chân cầu thang, mang dao găm sắt và sở hữu tag cảm thụ ma lực nhạy bén (`mana_attuned_sight`).
* **Người chơi 3 (`Orin`):** Đang ở con đường bên ngoài quán rượu (chưa vào phòng).

### Bước 1: Nhập liệu 100% Ngôn ngữ Tự nhiên trên Minimalist Web UI (0 Slash Command, 0 Button)
Trong vòng **1.8 giây**, Kael và Veyra gõ vào ô chat thuần văn bản trên trình duyệt (`WebSocketSpaAdapter`):
* **Kael:** *"Ta nén chặt hạt mana trong lõi ngực rồi xả bung toàn bộ xuống dưới hai lòng bàn chân để tạo luồng phản lực bắn thẳng lên gác lửng, chộp lấy cổ tên sát thủ trước khi hắn bóp cò!"*
* **Veyra:** *"Nhân lúc tên sát thủ mất tập trung, tôi đá văng cái đèn dầu trên bàn về phía chân cầu thang gỗ để cắt đường rút của hắn."*

### Bước 2: Stage-0 Guard & Adaptive `RoomActor` Batching (`D3b`, `D9`)
1. `WebSocketSpaAdapter` xác nhận ngay trạng thái đang xử lý tinh tế trên UI (không giật khung, không hiện thông số kỹ thuật).
2. `Llama Prompt Guard 2` (`<=512` tok) xác nhận sạch injection; Stage-0 heuristic thấy cả hai đều là hành động vật lý/chiến đấu sáng tạo -> định tuyến **`LANE_C_NEURO_SYMBOLIC`**.
3. Vì phòng có `>1` người chơi hoạt động, `RoomActor` gom cả hai hành động trong cửa sổ **3.0s adaptive tick-window** (early-flush ngay khi đủ nhóm/hết cửa sổ) để phân xử đồng thời tại **`room_seq = 42`**.
4. Hệ thống lắp ráp **Context Pyramid** (2.8K tok; Layer 1 `world_axioms` hit cache 1-hr TTL).

### Bước 3: Thực thi Axiomatic Harness & On-Demand Reasoning (`D14`, `D15`)
1. **Speculative Pre-Hydration + `HarnessToolRegistry`:**
   * `inspect_state`: nạp `player_hidden_physics` của Kael & Veyra, tags phòng (`dry_rotten_wood`, `oil_lantern`, `height_4m`), và `ambient_mana_density = 4.0` MP/cm³.
   * `query_precedents("mana particle downward thrust vault jump")`: chưa có án lệ khớp `>0.88` trong `precedent_registry` -> bật **On-Demand Reasoning** (`thinking_budget = 1,000` tok, tối đa 2 vòng tool).
2. **Suy luận Tiên đề (Mana Particle Mechanics + Material Chemistry):**
   * *Chênh lệch mật độ:* `core_density (35.0 MP/cm³) > ambient_mana_density (4.0 MP/cm³)` -> Kael **có thể** phát xạ luồng hạt mana theo hướng chủ đích xuống mặt sàn.
   * *Bảo toàn động lượng & Phân tán:* Không có cấu trúc định hướng (như ấn chú chân khí hay đồ nghề phản lực), hạt mana phân tán nhanh theo khoảng cách -> **không thể duy trì trạng thái bay**, nhưng xung lực tức thời đủ tạo cú bật nhảy bất thường ~3.5–4.0m (**Position: Desperate**, **Effect: Limited**).
   * *Giới hạn chịu tải kênh dẫn (`channel_tolerance = 18.0 MP/s`):* Xả đột ngột `28` mana trong 1 giây qua kinh mạch chân vượt ngưỡng chịu tải an toàn -> chắc chắn gây **nhiệt phản chấn (thermal backlash)** làm bỏng gân cổ chân (`body_integrity` giảm `-18`) dù cú nhảy thành công hay thất bại!
   * *Hóa học vật liệu (Veyra):* `oil_lantern` + `dry_rotten_wood` -> bùng cháy tức thì (`fire_hazard: spreading`), biến gác lửng thành bẫy khói và cản tầm ngắm tên sát thủ.
3. **Kiểm định & Tung xúc xắc trên Server:**
   * `verify_conservation`: xác nhận `mana_cost = 28 <= 64`, không vi phạm bảo toàn năng lượng, không tự sinh vật phẩm.
   * `roll_csprng`: Kael lăn `4` (Partial Success — *Blades* 4–5); Veyra lăn `6` (Full Success).
   * `record_precedent`: ghi đề xuất án lệ `UNFOCUSED_MANA_IMPULSE_VAULT` (`PROPOSED -> VERIFIED_CONSERVATION`) gắn `discoverer_player_id = kael_id` (lần sau có người thử lại, hệ thống chạy fast-path `thinking_budget = 0`).

### Bước 4: `StateDiffPatch` Validator & ACID PostgreSQL Commit
Bộ xác thực kiểm tra whitelist opcodes, từ chối mọi mutation không hợp lệ và commit nguyên tử vào PostgreSQL:

```json
{
  "verdict_id": "vrd_9f3a8c12",
  "room_id": "node_dry_bone_main_hall",
  "room_seq": 42,
  "lane": "LANE_C_NEURO_SYMBOLIC",
  "precedent_recorded": "UNFOCUSED_MANA_IMPULSE_VAULT",
  "rolls": { "kael": { "position": "DESPERATE", "effect": "LIMITED", "d6": 4 }, "veyra": { "position": "RISKY", "effect": "STANDARD", "d6": 6 } },
  "state_diff_patch": [
    { "op": "MODIFY_MANA_RESERVE", "target": "kael", "delta": -28 },
    { "op": "MODIFY_BODY_INTEGRITY", "target": "kael", "delta": -18 },
    { "op": "APPLY_STATUS", "target": "kael", "status": "scorched_ankles" },
    { "op": "MOVE_ENTITY_LOCAL", "target": "kael", "zone": "mezzanine_edge" },
    { "op": "SET_ROOM_AMBIENT_FLAG", "target": "node_dry_bone_main_hall", "flag": "burning_staircase", "value": "spreading" },
    { "op": "APPLY_STATUS", "target": "npc_silverblade_assassin", "status": "off_balance_smoke" }
  ]
}
```
*Toàn bộ payload trên được lưu bất biến vào `verdict_audit_log`, nhưng **TUYỆT ĐỐI KHÔNG** gửi ra giao diện người chơi.*

### Bước 5: 90/10 Shared-Scene Streaming & Temporal Fog of War (`WebSocketSpaAdapter`)
Trong **1 lần gọi Narrator duy nhất**, server phát trực tuyến (live stream `<1s` TTFT) theo đúng quyền tri giác tại `room_seq = 42` và lưu vào `player_chronicle_entries`:

#### (A) Luồng Công khai 90% (`---PUBLIC---` — gửi tới `present_player_ids = [Kael, Veyra]`)
> Một tiếng rít khô khốc xé toạc bầu không khí đặc quánh mùi rượu chua khi Kael dồn thân bật vọt lên không trung, mặt ván gỗ dưới gót chân y lõm xuống kéo theo một đợt bụi mùn nổ tung. Cú vọt bất thường nhanh chóng hụt đà chỉ sau vài sải tay — Kael không thể lơ lửng mà chỉ kịp bám chặt tay vào mép lan can gác lửng, làn khói khét lẹt thoảng ra từ ống ủng.
>
> Ngay phía dưới, cú đá dứt khoát của Veyra hất tung chiếc đèn dầu đập vỡ tan vào chân cầu thang gỗ mục. Ngọn lửa vàng vọt lập tức liếm dọc theo bậc thang khô khốc, cuộn lên từng mảng khói đen mù mịt. Tên sát thủ Hội Lưỡi Bạc trên gác giật mình lùi bước trước luồng khói táp thẳng vào mặt; mũi tên bật khỏi dây cung cắm phập vào cây xà ngang sát mang tai Kael. Lửa bắt đầu lan lên dầm gỗ phía trên, còn gã sát thủ đã rút đoản đao áp sát lấy mép lan can nơi Kael đang treo mình.

#### (B) Gợi ý Tri giác Riêng tư 10% (`---PRIVATE:<player_id>---` — chỉ gửi riêng từng WebSocket)
* **Chỉ Kael nhìn thấy:** *Hai cổ chân bạn bỏng rát như vừa bị dùi sắt nung đỏ xuyên thẳng qua gân cốt, còn lồng ngực đột ngột lạnh ngắt và rỗng toác sau cú xả lực quá ngưỡng chịu đựng.*
* **Chỉ Veyra nhìn thấy (nhờ `mana_attuned_sight`):** *Trong khoảnh khắc Kael bật lên, đôi mắt bạn bắt gặp một luồng hạt sáng đục tán xạ hỗn loạn dưới đế ủng y — một kiểu ép xung manh động không qua ấn chú. Đồng thời, dưới ánh lửa bập bùng, bạn thoáng thấy lớp nhựa xanh sẫm nhớp nháp bôi dọc sống mũi tên vừa cắm trên xà gỗ.*

#### (C) Temporal Fog of War — Người chơi 3 (`Orin`) mở cửa bước vào ở `room_seq = 43`
Ngay sau diễn biến trên, Orin gõ *"Tôi đẩy cửa bước vào Quán Rượu Xương Khô"*. Server ghi `players.joined_room_seq = 43` cho Orin:
* **Orin KHÔNG BAO GIỜ nhận được** bản ghi của `room_seq <= 42` (không thấy hành động/lời thoại trước đó của Kael và Veyra, càng không thấy cảm giác bỏng chân hay ánh mắt tri giác của họ).
* **Orin chỉ nhận một Room Entry Snapshot tươi mới phản ánh trạng thái vật lý hiện tại:**
  > *Cánh cửa bật mở táp thẳng một luồng khói đen khét lẹt mùi dầu hỏa vào mặt bạn. Cầu thang gỗ mục bên trái đang cháy bùng dữ dội, ván sàn giữa sảnh hằn hai vết lõm ám bụi bất thường. Phía trên mép lan can gác lửng, một kẻ lạ mặt đang cố bám tay lơ lửng giữa làn khói trong khi một bóng áo đen lăm lăm đoản đao áp sát lấy y; gần chân cầu thang, một người phụ nữ cầm dao găm đang lùi khỏi ngọn lửa.*

---

## 5. Hợp Đồng Định Danh Chung (Canonical Contracts — Rev 2)

Mọi tài liệu đặc tả và mã nguồn phải dùng **chính xác** tên bảng dữ liệu, enum và giao diện TypeScript dưới đây để bảo đảm không có sai lệch giữa các module:

### 5.1 15 Bảng Cốt lõi + 3 Bảng Vận hành/Chronicle PostgreSQL (Chi tiết DDL tại [03-architecture-data-and-webui.md](docs/spec/03-architecture-data-and-webui.md))
* **Thế giới & LOD:** `world_nodes`, `world_edges`, `canonical_facts`, `world_events`
* **NPC & Chính trị Phe phái:** `npcs`, `npc_player_relations`, `factions`, `faction_territories`
* **Người chơi & Vật lý Ẩn:** `players`, `player_hidden_physics`
* **Tiên đề, Án lệ & Phân xử:** `world_axioms`, `precedent_registry`, `verdict_audit_log`
* **Độc bản 1-of-1:** `world_uniques`, `unique_lineage_ledger`
* **Vận hành & Fog-of-War Chronicle:** `room_public_narration` (văn xuôi công khai chuẩn hóa theo `(room_id, room_seq)`), `player_chronicle_entries` (biên niên sử cá nhân tham chiếu `room_public_narration` + private cues phục vụ Fog of War & reconnect an toàn), `llm_usage_ledger`

### 5.2 5 Giao diện TypeScript Cốt lõi
* `TransportAdapter` — Tầng trừu tượng giao tiếp (`WebSocketSpaAdapter` chuẩn chính cho cả Alpha & v1+; mở rộng được cho gateway mobile/terminal tương lai).
* `LlmClient` — Tầng trừu tượng gọi LLM (`SingleProviderLlmClient` cho Alpha; `MultiProviderRouterLlmClient` + Open-Weight Fallback cho v1+).
* `RoomActor` — Bộ điều phối đồng thời theo phòng trong bộ nhớ với cửa sổ tick thích ứng (`Adaptive Tick Window`) và mốc tuần tự `room_seq`.
* `HarnessToolRegistry` — Tập 6 tool nguyên thủy thống nhất (`inspect_state`, `query_precedents`, `verify_conservation`, `roll_csprng`, `propose_state_diff`, `record_precedent`).
* `StateDiffPatch` — Cấu trúc gói cập nhật trạng thái gồm 18 `StateDiffOp` chuẩn, bắt buộc đi qua bộ kiểm định whitelist trước khi commit ACID.

---

## 6. Mục Lục Đặc Tả Chi Tiết (Specification Index)

Hãy đọc các tài liệu mô-đun theo đúng thứ tự kiến trúc dưới đây:

1. **[01-world-lod-and-simulation.md](docs/spec/01-world-lod-and-simulation.md)** — *Thế giới, Lazy LOD (`L0–L6`), Room Entry Snapshot, NPC có trạng thái, Chính trị Phe phái & Mô phỏng Vĩ mô:*  
   Cấu trúc địa lý *Elastic Hub & Frontier*, quy trình sinh thế giới *Deterministic Skeleton / Semantic Skin*, luật chống retcon (`ltree` Constraint Envelopes, Shared Edge Contracts, Neighbor Halos), **Room Entry Snapshot & Temporal Fog of War**, Tiered Mutability Zones, dựng cứ điểm bang hội vào LOD, trí nhớ NPC cách ly 3 lớp, kế thừa khi NPC chết, đồng hồ 1:1 + Zero-LLM Macro Chronicle Ticks và Context Pyramid `O(1)`.
2. **[02-axiomatic-harness-verdict-and-1of1.md](docs/spec/02-axiomatic-harness-verdict-and-1of1.md)** — *Axiomatic World Harness, Hiến pháp Hạt Mana, Sổ Án lệ, Động cơ Phân xử & Rèn 1-of-1 DSL:*  
   Hiến pháp `world_axioms` bán-định lượng (`AX-01`..`AX-07`, kèm ví dụ đầy đủ về Cơ học Hạt Mana), lớp vật lý ẩn `player_hidden_physics`, vòng đời `precedent_registry`, hợp đồng `HarnessToolRegistry` & lộ trình Alpha -> Full Agentic ReAct (6 cơ chế tối ưu request), 3-Lane Safe Router + Narrator **90/10 Shared Public Stream & Private Cues** + Pure Diegetic Prose + Ruthless Consequences, và dây chuyền rèn 1-of-1 Dynamic DSL + van dormancy 30–60 ngày.
3. **[03-architecture-data-and-webui.md](docs/spec/03-architecture-data-and-webui.md)** — *Kiến trúc Hệ thống (TS Monorepo + Minimalist Web UI SPA/PWA + Postgres + Redis), Lược đồ DB, Room-Actor, Fog-of-War Streaming & Kinh tế Token:*  
   Stack TypeScript Monorepo (Backend Node/Bun + Frontend Vite/React/Tailwind + shared Zod WebSocket protocol) + PostgreSQL + Redis, toàn bộ SQL DDL sản xuất cho 15 bảng cốt lõi + 3 bảng vận hành/chronicle (`room_public_narration`, `player_chronicle_entries`, `llm_usage_ledger`), Adaptive `RoomActor` với `world_nodes.room_seq` / `players.joined_room_seq` Temporal Presence Window & 90/10 WebSocket fan-out, sub-room whisper/line-of-sight scoping (`players.sub_locale_tag`), `TransportAdapter` (`WebSocketSpaAdapter`), `LlmClient` & Prompt Caching, bảo mật chống injection (`Llama Prompt Guard 2 <=512 tok`) và mô hình kinh tế đơn vị 2026.
4. **[04-mvp-roadmap-and-evals.md](docs/spec/04-mvp-roadmap-and-evals.md)** — *Lộ trình Triển khai v0.1 Closed Alpha, Vòng lặp Onboarding & Bộ Kiểm thử Chuẩn (Golden Evals):*  
   Kế hoạch cắt lát dọc từ `M0` đến `M5` (North Star), thiết kế trải nghiệm Phút-1 đến Ngày-7 trên Minimalist Pure-Chat Web UI (100% chat tự nhiên, 0 HUD số liệu/nút bấm) hướng về Chính trị Phe phái/PvE, và bộ 11 Golden Eval Test Suite tự động nghiệm thu toàn bộ bất biến hệ thống bao gồm **Multiplayer Temporal Fog of War & Per-Player Perception Isolation**.
