# Project Openworld (PJOW)

> **Gritty Dark Fantasy Text-Based MMORPG** — AI-native sandbox với độ tự do kiểu *Minecraft* bị ràng buộc bởi **Hệ Tiên Đề Vật Lý (Axiomatic Harness)**, **Thế Giới Sinh Lười Phân Cấp (Hierarchical Lazy LOD `L0–L6`)**, **Kỹ Năng Độc Bản 1-of-1 Đúc DSL Động**, và **Minimalist Pure-Chat Web UI** có **Temporal Fog of War** theo từng người chơi.

[![CI](https://github.com/DangTAnh/PJOW/actions/workflows/ci.yml/badge.svg)](https://github.com/DangTAnh/PJOW/actions/workflows/ci.yml)

---

## Triết Lý Cốt Lõi

> **"Deterministic Skeleton, Semantic Skin — Code sở hữu chân lý; LLM sở hữu ngữ nghĩa, suy luận tiên đề và văn phong."**

- **Gritty Dark Fantasy (M-Rated) & Hậu Quả Khắc Nghiệt:** Ám sát, độc dược, tử linh thuật, chính trị phe phái; hành động liều lĩnh nhận hậu quả tức thì không hộp thoại xác nhận; `100%` văn xuôi nhập vai thuần túy (*Pure Diegetic Prose*, không lộ số/HP/DC trên UI) kèm sổ kiểm toán `verdict_audit_log` bất biến ở backend.
- **Game-as-an-Axiomatic-Harness:** Người chơi tự do sáng tạo bằng ngôn ngữ tự nhiên dựa trên 7 Tiên đề bán-định lượng (`AX-01`..`AX-07`, bao gồm Cơ học Hạt Mana). Lớp vật lý ẩn (`player_hidden_physics`) chặn đứng lách luật giả-khoa-học; các hiện tượng mới hợp lệ đóng băng vĩnh viễn vào `precedent_registry`.
- **Minimalist Pure-Chat Web UI & 90/10 Fog of War:** Khung chat WebSocket thuần ngôn ngữ tự nhiên (Vite + React + TS). Nhiều người trong cùng phòng được gom vào **1 Input Batch (`RoomActor`)** và sinh **1 Output Stream duy nhất** tách `---PUBLIC---` (90% cảnh chung) + `---PRIVATE:<player_id>---` (10% cảm nhận/thì thầm riêng) theo mốc `room_seq` — người vào sau tuyệt đối không thấy lịch sử trước khi bước vào.
- **Elastic Hub & Frontier + Lazy LOD (`L0–L6`):** Khởi đầu 1 Quốc gia (3–5 Vùng, 1–2 Hub) tránh *Ghost Town*, mở toàn bộ chiều sâu Lazy LOD (`L4–L6`), NPC 3 tầng cô lập trí nhớ + chết vĩnh viễn có kế vị, chính trị phe phái & công trình người chơi, mô phỏng vùng trống `0-LLM`.
- **1-of-1 World-Unique ("Localized Axiom Exceptions"):** Đúc động `100%` bằng LLM sang Mechanical DSL qua Power-Budget Engine (`90–150 pts`), Static Linter, Mandatory Counterplay Weakness, Sandbox Dry-Run và ACID CAS `world_uniques`.

---

## Kiến Trúc & Tech Stack

- **Monorepo:** TypeScript Full-Stack (`apps/web`, `apps/server`, `packages/protocol`, `packages/eval-suite`)
- **Frontend:** Vite + React + TypeScript + TailwindCSS + WebSocket (`WebSocketSpaAdapter`)
- **Backend:** Node.js 22+ / Bun (Modular Monolith → Zone-Sharded Stateful Workers + Adaptive `RoomActor`)
- **Database & Cache:** PostgreSQL 16+ (`ltree`, `JSONB`, `pgvector`, ACID `world_uniques`) + Redis 7+ (PubSub, single-flight locks, tick queues, rate limits)
- **LLM Layer:** `SingleProviderLlmClient` cho v0.1 Closed Alpha → `MultiProviderRouterLlmClient` + Open-Weight Dark Fantasy Fallback cho Public MMO

---

## Tài Liệu Đặc Tả (Specification Suite)

| Tài liệu | Nội dung chính |
| :--- | :--- |
| **[SPEC.md](SPEC.md)** | Tổng quan điều hành, 5 trụ cột, 15 quyết định kiến trúc (**ADRs D1–D15**, Rev 2) và kịch bản đầu-cuối |
| **[01 — World LOD & Simulation](docs/spec/01-world-lod-and-simulation.md)** | Elastic Hub & Frontier, Lazy LOD `L0–L6`, Room Entry Snapshot, NPC 3 tầng, Chính trị Phe phái & Chronicle Ticks `0-LLM` |
| **[02 — Axiomatic Harness, Verdict & 1-of-1](docs/spec/02-axiomatic-harness-verdict-and-1of1.md)** | 7 Tiên đề bán-định lượng (Hạt Mana), `precedent_registry`, `HarnessToolRegistry` (Alpha → ReAct), 90/10 Narrator & 1-of-1 Dynamic DSL |
| **[03 — Architecture, Data & Web UI](docs/spec/03-architecture-data-and-webui.md)** | Kiến trúc TS Monorepo, PostgreSQL DDL đầy đủ (15 bảng lõi + 3 bảng vận hành), `RoomActor`, WebSocket 90/10 Fog of War, `LlmClient` & Unit Economics |
| **[04 — MVP Roadmap & Golden Evals](docs/spec/04-mvp-roadmap-and-evals.md)** | Lộ trình cắt lát dọc `M0 → M5`, Onboarding văn xuôi thuần chat & Bộ kiểm thử chuẩn `EVAL-01`..`EVAL-11` |

---

## Lộ Trình Triển Khai

1. **M0 — Foundation:** TS Monorepo, Docker Compose (`PostgreSQL 16 + ltree + pgvector`, `Redis 7`), DDL migration & Launch Country seed.
2. **M1 — Axiomatic Harness & Single-Room Web UI:** Minimalist Pure-Chat Web UI streaming + Stage-0 Router + 6-tool `HarnessToolRegistry` + `precedent_registry`.
3. **M2 — Lazy LOD `L0–L6` & Living World:** Materialization single-flight lock, Room Entry Snapshot, NPC 3 tầng cô lập trí nhớ, Tiered Mutability Zones & Macro Ticks `0-LLM`.
4. **M3 — Faction Politics & 1-of-1 Dynamic DSL:** Tranh giành lãnh thổ/cứ điểm biên thùy, dựng POI người chơi vào `world_nodes` & pipeline rèn 1-of-1 DSL động.
5. **M4 — Multi-Player `RoomActor` 90/10 & Closed Alpha:** Đồng bộ nhóm `2.5–4.0s`, Fog of War + Whisper Scoping, soak test 50 WS clients & mở cửa Alpha (20–100 tester).
6. **M5 — North Star:** Full Agentic ReAct Harness (6 cơ chế tối ưu request), Multi-Provider Dark Fantasy Fallback & Public MMO.

Theo dõi chi tiết 4 phân khu công việc tại mục **GitHub Issues**.
