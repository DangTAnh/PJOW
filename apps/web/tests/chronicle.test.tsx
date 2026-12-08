import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  ClientFrameSchema,
  findProseNumberLeaks,
  type ClientFrame,
  type OriginHook,
  type ServerFrame,
} from '@pjow/protocol';
import { App } from '../src/App.js';
import type { WebSocketFactory, WebSocketLike } from '../src/hooks/useChronicleSocket.js';
import {
  deriveSessionKey,
  loadLastChronicleId,
} from '../src/lib/chronicleStorage.js';

class MockWebSocket implements WebSocketLike {
  readyState = 0; // CONNECTING
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  readonly url: string;
  readonly sentFrames: ClientFrame[] = [];

  constructor(url: string) {
    this.url = url;
  }

  send(data: string): void {
    const parsed = ClientFrameSchema.parse(JSON.parse(data));
    this.sentFrames.push(parsed);
  }

  close(): void {
    this.readyState = 3;
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  receive(frame: ServerFrame): void {
    this.onmessage?.({ data: JSON.stringify(frame) } as MessageEvent);
  }

  drop(): void {
    this.readyState = 3;
    this.onclose?.({ code: 1006, reason: 'network_drop' } as CloseEvent);
  }
}

function createMockSocketHarness() {
  const sockets: MockWebSocket[] = [];
  const factory: WebSocketFactory = (url) => {
    const socket = new MockWebSocket(url);
    sockets.push(socket);
    return socket;
  };
  return {
    factory,
    sockets,
    latest: () => {
      const sock = sockets[sockets.length - 1];
      if (!sock) {
        throw new Error('No MockWebSocket created yet');
      }
      return sock;
    },
  };
}

function assertStrictPureDiegeticUi(container: HTMLElement): void {
  // Zero mandatory action buttons, zero modal dialogs, zero HP/MP/XP bars
  expect(container.querySelectorAll('button')).toHaveLength(0);
  expect(
    container.querySelectorAll(
      'dialog, [role="dialog"], [role="alertdialog"], progress, meter, [role="progressbar"]',
    ),
  ).toHaveLength(0);

  const visibleText = container.textContent ?? '';
  expect(findProseNumberLeaks(visibleText)).toEqual([]);

  // Zero mechanical HUD keywords or slash-command UI instructions
  expect(visibleText).not.toMatch(/\b(?:HP|MP|XP|DC\s*\d+|Level\s*\d+|Inventory\s*Slot)\b/i);
  expect(visibleText).not.toMatch(/\b(?:SOLO_FIFO|ADAPTIVE_BATCH|TACTICAL_ROUND)\b/);
  expect(visibleText).not.toMatch(/\[(?:PRIVATE|WHISPER|PUBLIC|PERCEPTION|SYSTEM)\]/i);
  expect(visibleText).not.toMatch(/\/(?:attack|look|cast|whisper|help)\b/i);
}

describe('Minimalist Pure-Chat Chronicle Web UI', () => {
  it('renders live streaming public prose chunks and finalizes with monotonic cursor', () => {
    const harness = createMockSocketHarness();
    const { container } = render(
      <App
        socketOptions={{
          wsUrl: 'ws://test.local/ws',
          initialInviteKey: 'VALDRIS-ALPHA-01',
          webSocketFactory: harness.factory,
          heartbeatIntervalMs: 0,
        }}
      />,
    );

    const sock = harness.latest();
    act(() => {
      sock.open();
      sock.receive({
        type: 'auth.welcome',
        playerId: 'player-kael',
        sessionId: 'sess-1',
        characterName: 'Kael',
        roomId: 'room-dry-bone',
        roomSeq: 41,
        lastCursorId: 0,
      });
    });

    expect(screen.getByTestId('connection-status')).toHaveTextContent(/chronicle live/i);

    act(() => {
      sock.receive({
        type: 'presence.processing',
        roomSeq: 42,
        mode: 'ADAPTIVE_BATCH',
      });
    });

    expect(screen.getByTestId('presence-pulse')).toHaveTextContent(
      /Voices and footsteps converge/i,
    );

    // Stream chunks progressively via scene.stream.start -> delta -> public_chunk -> end
    act(() => {
      sock.receive({
        type: 'scene.stream.start',
        streamId: 'str-42',
        roomSeq: 42,
      });
      sock.receive({
        type: 'scene.stream.delta',
        streamId: 'str-42',
        delta: 'A dry hiss tears through the sour tavern air as Kael vaults ',
      });
    });

    const activeEntry = screen.getByTestId('chronicle-entry');
    expect(activeEntry).toHaveAttribute('data-streaming', 'true');
    expect(activeEntry).toHaveTextContent(
      'A dry hiss tears through the sour tavern air as Kael vaults',
    );

    act(() => {
      sock.receive({
        type: 'public_chunk',
        streamId: 'str-42',
        roomSeq: 42,
        delta: 'toward the rotting mezzanine railing, scorched dust curling from his boots.',
      });
      sock.receive({
        type: 'scene.stream.end',
        streamId: 'str-42',
        cursorId: 108,
        roomSeq: 42,
      });
    });

    expect(screen.getByTestId('chronicle-entry')).toHaveAttribute('data-streaming', 'false');
    expect(screen.getByTestId('chronicle-entry')).toHaveTextContent(
      'A dry hiss tears through the sour tavern air as Kael vaults toward the rotting mezzanine railing, scorched dust curling from his boots.',
    );

    const sessionKey = deriveSessionKey({ playerId: 'player-kael' });
    expect(loadLastChronicleId(sessionKey)).toBe(108);
    assertStrictPureDiegeticUi(container);
  });

  it('visually separates public prose, private perception cues, and hushed whispers without mechanical badges', () => {
    const harness = createMockSocketHarness();
    const { container } = render(
      <App
        socketOptions={{
          wsUrl: 'ws://test.local/ws',
          initialInviteKey: 'VALDRIS-ALPHA-02',
          webSocketFactory: harness.factory,
          heartbeatIntervalMs: 0,
        }}
      />,
    );

    const sock = harness.latest();
    act(() => {
      sock.open();
      sock.receive({
        type: 'auth.welcome',
        playerId: 'player-veyra',
        sessionId: 'sess-2',
        characterName: 'Veyra',
        roomId: 'room-dry-bone',
        roomSeq: 42,
        lastCursorId: 0,
      });
      sock.receive({
        type: 'room.entry_snapshot',
        cursorId: 200,
        roomSeq: 42,
        locationTitle: 'Dry Bone Tavern — Main Hall',
        prose:
          'Smoke curls lazily across warped cedar beams while iron-shod boots scrape near the hearth.',
      });
      sock.receive({
        type: 'cue.private',
        cursorId: 201,
        roomSeq: 42,
        kind: 'PRIVATE_CUE',
        prose:
          'Beneath the firelight, your eyes catch a faint smear of dark green resin along the crossbow bolt.',
      });
      sock.receive({
        type: 'private_chunk',
        streamId: 'str-whisp-1',
        cursorId: 202,
        roomSeq: 42,
        kind: 'WHISPER_EXCHANGE',
        delta: 'Kael leans close beside the hearth and murmurs: ',
      });
      sock.receive({
        type: 'private_chunk',
        streamId: 'str-whisp-1',
        cursorId: 202,
        roomSeq: 42,
        kind: 'WHISPER_EXCHANGE',
        delta: '"Meet me behind the salt warehouse once the watch changes."',
      });
      sock.receive({
        type: 'stream_end',
        streamId: 'str-whisp-1',
        cursorId: 202,
        roomSeq: 42,
      });
    });

    expect(screen.getByTestId('chronicle-heading')).toHaveTextContent(
      'Dry Bone Tavern — Main Hall',
    );

    const entries = screen.getAllByTestId('chronicle-entry');
    expect(entries).toHaveLength(3);

    const [snapshotEl, privateCueEl, whisperEl] = entries;
    expect(snapshotEl).toHaveAttribute('data-channel', 'public');
    expect(snapshotEl).toHaveAttribute('data-entry-kind', 'ROOM_ENTRY_SNAPSHOT');

    expect(privateCueEl).toHaveAttribute('data-channel', 'private');
    expect(privateCueEl).toHaveAttribute('data-entry-kind', 'PRIVATE_CUE');
    expect(privateCueEl?.innerHTML).toContain('italic');
    expect(privateCueEl).toHaveTextContent(/dark green resin/i);

    expect(whisperEl).toHaveAttribute('data-channel', 'whisper');
    expect(whisperEl).toHaveAttribute('data-entry-kind', 'WHISPER_EXCHANGE');
    expect(whisperEl?.innerHTML).toContain('italic');
    expect(whisperEl).toHaveTextContent(/salt warehouse/i);

    assertStrictPureDiegeticUi(container);
  });

  it('persists lastChronicleId and hydrates incrementally on F5 refresh and network reconnect while preserving Fog of War', () => {
    vi.useFakeTimers();
    try {
      const firstHarness = createMockSocketHarness();
      const firstRender = render(
        <App
          socketOptions={{
            wsUrl: 'ws://test.local/ws',
            initialInviteKey: 'VALDRIS-ORIN-KEY',
            webSocketFactory: firstHarness.factory,
            heartbeatIntervalMs: 0,
            reconnectBaseDelayMs: 250,
          }}
        />,
      );

      const sock1 = firstHarness.latest();
      act(() => {
        sock1.open();
        sock1.receive({
          type: 'auth.welcome',
          playerId: 'player-orin',
          sessionId: 'sess-orin-1',
          characterName: 'Orin',
          roomId: 'room-dry-bone',
          roomSeq: 43,
          lastCursorId: 0,
        });
        // Orin enters at roomSeq=43: receives fresh RoomEntrySnapshot ONLY (never roomSeq <= 42)
        sock1.receive({
          type: 'room.entry_snapshot',
          cursorId: 430,
          roomSeq: 43,
          locationTitle: 'Dry Bone Tavern',
          prose:
            'Black lamp-oil smoke rushes into your face as you push the door wide; scorch hollows scar the floorboards.',
        });
      });

      expect(screen.getByText(/Black lamp-oil smoke rushes into your face/i)).toBeInTheDocument();

      // Simulate browser F5 refresh (unmount & fresh mount using persisted storage)
      firstRender.unmount();

      const secondHarness = createMockSocketHarness();
      const { container } = render(
        <App
          socketOptions={{
            wsUrl: 'ws://test.local/ws',
            webSocketFactory: secondHarness.factory,
            heartbeatIntervalMs: 0,
            reconnectBaseDelayMs: 250,
          }}
        />,
      );

      // Previously witnessed snapshot is restored immediately from player-scoped storage
      expect(screen.getByText(/Black lamp-oil smoke rushes into your face/i)).toBeInTheDocument();

      const sock2 = secondHarness.latest();
      act(() => {
        sock2.open();
      });

      // auth.hello carries persisted BIGSERIAL cursor 430
      expect(sock2.sentFrames[0]).toMatchObject({
        type: 'auth.hello',
        playerId: 'player-orin',
        lastCursorId: 430,
      });

      act(() => {
        sock2.receive({
          type: 'auth.welcome',
          playerId: 'player-orin',
          sessionId: 'sess-orin-2',
          characterName: 'Orin',
          roomId: 'room-dry-bone',
          roomSeq: 45,
          lastCursorId: 432,
        });
      });

      // Automatically requests incremental hydration after cursor 430
      expect(sock2.sentFrames[1]).toEqual({
        type: 'chronicle.sync_request',
        afterCursorId: 430,
        limit: 50,
      });

      act(() => {
        sock2.receive({
          type: 'chronicle.sync_response',
          latestCursorId: 432,
          entries: [
            {
              cursorId: 431,
              roomSeq: 44,
              kind: 'PUBLIC_SCENE',
              playerInputEcho: 'I haul a water bucket toward the blazing stairs.',
              prose:
                'Steam erupts with a violent hiss as grey water crashes over the burning risers.',
              createdAtIso: '2026-12-07T15:35:00.000Z',
            },
            {
              cursorId: 432,
              roomSeq: 45,
              kind: 'PRIVATE_CUE',
              playerInputEcho: null,
              prose: 'Ash clings sharply to the back of your throat.',
              createdAtIso: '2026-12-07T15:36:00.000Z',
            },
          ],
        });
      });

      expect(screen.getByText(/Steam erupts with a violent hiss/i)).toBeInTheDocument();
      expect(screen.getByText(/Ash clings sharply to the back of your throat/i)).toBeInTheDocument();

      // Simulate mid-session network drop and automatic reconnect hydration
      act(() => {
        sock2.drop();
      });
      expect(screen.getByTestId('connection-status')).toHaveTextContent(/mending link/i);

      act(() => {
        vi.advanceTimersByTime(300);
      });

      const sock3 = secondHarness.latest();
      expect(sock3).not.toBe(sock2);

      act(() => {
        sock3.open();
        sock3.receive({
          type: 'auth.welcome',
          playerId: 'player-orin',
          sessionId: 'sess-orin-3',
          characterName: 'Orin',
          roomId: 'room-dry-bone',
          roomSeq: 46,
          lastCursorId: 433,
        });
      });

      expect(sock3.sentFrames[1]).toEqual({
        type: 'chronicle.sync_request',
        afterCursorId: 432,
        limit: 50,
      });

      act(() => {
        sock3.receive({
          type: 'hydrate_chronicle',
          latestCursorId: 433,
          entries: [
            {
              cursorId: 433,
              roomSeq: 46,
              kind: 'PUBLIC_SCENE',
              playerInputEcho: null,
              prose: 'The tavern watchbell begins to toll somewhere beyond the rain.',
              createdAtIso: '2026-12-07T15:37:00.000Z',
            },
          ],
        });
      });

      expect(screen.getByText(/tavern watchbell begins to toll/i)).toBeInTheDocument();
      // Duplicate prevention: snapshot still rendered exactly once
      expect(screen.getAllByText(/Black lamp-oil smoke rushes into your face/i)).toHaveLength(1);
      assertStrictPureDiegeticUi(container);
    } finally {
      vi.useRealTimers();
    }
  });

  it('handles pure-chat diegetic onboarding (invite seal + origin hooks) with zero buttons or modals', () => {
    const harness = createMockSocketHarness();
    const { container } = render(
      <App
        socketOptions={{
          wsUrl: 'ws://test.local/ws',
          webSocketFactory: harness.factory,
          heartbeatIntervalMs: 0,
        }}
      />,
    );

    // Threshold prose invites the seal purely in narrative chat
    expect(screen.getByTestId('connection-status')).toHaveTextContent(/threshold/i);
    expect(screen.getByText(/Speak your alpha invite seal/i)).toBeInTheDocument();
    assertStrictPureDiegeticUi(container);

    const input = screen.getByTestId('natural-input');
    fireEvent.change(input, {
      target: { value: 'Here is my seal: ASH-VALDRIS-99' },
    });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });

    const sock = harness.latest();
    act(() => {
      sock.open();
    });

    expect(sock.sentFrames[0]).toMatchObject({
      type: 'auth.hello',
      inviteKey: 'ASH-VALDRIS-99',
      lastCursorId: 0,
    });

    const serverHooks: OriginHook[] = [
      {
        id: 'hook-directorate',
        title: 'Debt of the Red Ledger',
        factionSlug: 'blood_tax_directorate',
        factionName: 'Blood-Tax Directorate',
        openingProse: 'A crimson warrant rests heavy in your coat pocket.',
        rumorHooks: ['A customs clerk vanished near Red Ash before dawn.'],
        startingNodeSlug: 'r_cinderport_docks_tavern',
        initialTags: ['harbor_debtor'],
      },
      {
        id: 'hook-lantern',
        title: 'Keeper of the Guttering Wick',
        factionSlug: 'church_of_the_guttering_lantern',
        factionName: 'Church of the Guttering Lantern',
        openingProse: 'Your brass censer smells faintly of quarantine tallow.',
        rumorHooks: ['Pale mist gathers around the outer graveyard dike.'],
        startingNodeSlug: 'r_cinderport_docks_tavern',
        initialTags: ['lantern_oath'],
      },
      {
        id: 'hook-silverblade',
        title: 'The Unpaid Mark',
        factionSlug: 'silverblade_syndicate',
        factionName: 'Silverblade Syndicate',
        openingProse: 'A scarred silver coin sits warm inside your glove.',
        rumorHooks: ['Whisper-brokers are recruiting cutthroats in the dry-dock alley.'],
        startingNodeSlug: 'r_cinderport_docks_tavern',
        initialTags: ['alchemical_nose'],
      },
    ];

    act(() => {
      sock.receive({
        type: 'auth.welcome',
        playerId: 'player-mara',
        sessionId: 'sess-mara',
        characterName: 'Wanderer',
        roomId: 'room-threshold',
        roomSeq: 1,
        lastCursorId: 0,
        onboardingRequired: true,
        originHooks: serverHooks,
      });
    });

    // All 3 Origin Hooks appear woven as pure prose without any buttons or popups
    expect(screen.getByText(/Debt of the Red Ledger/i)).toBeInTheDocument();
    expect(screen.getByText(/Keeper of the Guttering Wick/i)).toBeInTheDocument();
    expect(screen.getByText(/The Unpaid Mark/i)).toBeInTheDocument();
    assertStrictPureDiegeticUi(container);

    // Player reacts in pure natural language
    fireEvent.change(input, {
      target: {
        value:
          'I pull my hood down over my scarred cheek; call me Mara, fleeing with the Silverblade coin as I inspect the leaking cask.',
      },
    });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });

    const submitFrame = sock.sentFrames.find((frame) => frame.type === 'action.submit');
    expect(submitFrame).toBeDefined();
    expect(submitFrame?.type === 'action.submit' ? submitFrame.text : '').toContain('call me Mara');

    assertStrictPureDiegeticUi(container);
  });

  it('preserves paired public and private prose during cursor hydration and handles diegetic errors without modals', () => {
    const harness = createMockSocketHarness();
    const { container } = render(
      <App
        socketOptions={{
          wsUrl: 'ws://test.local/ws',
          initialInviteKey: 'VALDRIS-PAIR-01',
          webSocketFactory: harness.factory,
          heartbeatIntervalMs: 0,
        }}
      />,
    );

    const sock = harness.latest();
    act(() => {
      sock.open();
      sock.receive({
        type: 'auth.welcome',
        playerId: 'player-paired',
        sessionId: 'sess-paired',
        characterName: 'Corvus',
        roomId: 'room-hearth',
        roomSeq: 10,
        lastCursorId: 50,
      });
      sock.receive({
        type: 'chronicle.sync_response',
        latestCursorId: 50,
        entries: [
          {
            cursorId: 50,
            roomSeq: 10,
            kind: 'PUBLIC_SCENE',
            playerInputEcho: 'I test the cracked lantern glass with my gloved thumb.',
            prose: 'Soot flakes from the brass collar onto the scarred floorboards.',
            privateProse: 'A faint pulse of cold mana hums along the fractured glass.',
            createdAtIso: '2026-12-07T15:40:00.000Z',
          },
        ],
      });
      sock.receive({
        type: 'error.diegetic',
        code: 'RATE_LIMITED',
        message: 'Catch your breath before pressing the dark again.',
      });
    });

    expect(screen.getByText(/Soot flakes from the brass collar/i)).toBeInTheDocument();
    expect(screen.getByText(/faint pulse of cold mana hums/i)).toBeInTheDocument();
    expect(screen.getByText(/Catch your breath before pressing the dark again/i)).toBeInTheDocument();

    // AUTH_FAILED returns gracefully to the threshold without modals
    act(() => {
      sock.receive({
        type: 'error.diegetic',
        code: 'AUTH_FAILED',
        message: 'The customs watchman shakes his head; that wax seal is cracked.',
      });
    });

    expect(screen.getByTestId('connection-status')).toHaveTextContent(/threshold/i);
    assertStrictPureDiegeticUi(container);
  });

  it('falls back to 4 canonical dark fantasy origin hooks when onboarding omits explicit hooks', () => {
    const harness = createMockSocketHarness();
    const { container } = render(
      <App
        socketOptions={{
          wsUrl: 'ws://test.local/ws',
          initialInviteKey: 'VALDRIS-FALLBACK-01',
          webSocketFactory: harness.factory,
          heartbeatIntervalMs: 0,
        }}
      />,
    );

    const sock = harness.latest();
    act(() => {
      sock.open();
      sock.receive({
        type: 'auth.welcome',
        playerId: 'player-newcomer',
        sessionId: 'sess-newcomer',
        characterName: 'Wanderer',
        roomId: 'room-docks',
        roomSeq: 1,
        lastCursorId: 0,
        onboardingRequired: true,
      });
    });

    expect(screen.getByText(/Blood-Tax Directorate/i)).toBeInTheDocument();
    expect(screen.getByText(/Church of the Guttering Lantern/i)).toBeInTheDocument();
    expect(screen.getByText(/Blackiron Smelters Guild/i)).toBeInTheDocument();
    expect(screen.getByText(/Silverblade Syndicate/i)).toBeInTheDocument();
    assertStrictPureDiegeticUi(container);
  });
});
