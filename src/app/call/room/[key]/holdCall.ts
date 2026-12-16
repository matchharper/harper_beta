/**
 * Meet 안에서 통화 하나를 처음부터 끝까지 맡는다: 사람이 오면 음성 세션을 열고, 나눈 말을 5초마다 서버에 남기고, 끊기면 다시 잇고,
 * Harper가 끊기로 했거나 시간이 다 됐거나 상대가 나가면 끝낸다. 무엇을 말할지와 언제 끝낼지는 Harper가 정한다(desk/CALL.md와 준비한 글).
 */
type Turn = { who: "harper" | "them"; text: string; at: string };
type Reason = "finished" | "time_limit" | "they_left" | "connection_lost" | "could_not_join";

const REPORT_MS = 5_000;
/** 입장 알림이 오지 않아도 이만큼 지나면 먼저 인사한다. */
const START_ANYWAY_MS = 25_000;
/** 끊기로 한 뒤 양쪽이 이만큼 조용하면 끊는다. */
const HANGUP_QUIET_MS = 3_000;
const HANGUP_AT_MOST_MS = 45_000;
/** 들어와 있던 사람이 모두 나가고 이만큼 지나면 끝낸다. */
const EMPTY_MS = 20_000;
/** 아무 말도 들리지 않을 때: 사람이 있는 줄 알면 3분, 아직 아무도 오지 않았을 수 있으면 8분. */
const SILENT_MS = 3 * 60_000;
const SILENT_ALONE_MS = 8 * 60_000;
const HEARD = 0.012;

export function holdCall({ room, audio, onSpeaking }: { room: string; audio: HTMLAudioElement; onSpeaking: (on: boolean) => void }) {
  const began = Date.now();
  let stopped = false;
  let peer: RTCPeerConnection | null = null;
  let channel: RTCDataChannel | null = null;
  let microphone: MediaStream | null = null;
  let voice: MediaStream | null = null; // 음성 세션에 보내는 소리
  let connecting = false;
  let failures = 0;
  let everLive = false;

  const turns: Turn[] = [];
  let base = 0; // 이 화면이 열리기 전에 서버에 있던 말의 수
  let sent = 0;
  let known = false;
  let here: string[] = [];
  let emptySince = 0;
  let plan = { minutes: 60, limit: 70, startedAt: 0 };
  const told = new Set<string>();

  let heardAt = 0; // 상대의 소리나 말
  let spokeAt = 0; // Harper의 소리
  let playsUntil = 0; // 소리를 잴 수 없을 때 글자 수로 어림한 끝
  let heardFor = 0;
  let deltaAt = 0;
  let hangupAt = 0;
  let seconds = 0;
  const calls = new Map<string, boolean>();

  const post = async (body: Record<string, unknown>) => {
    const response = await fetch("/api/headhunter/call", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ room, ...body }) });
    if (!response.ok) throw new Error(`${body.action} ${response.status}`);
    return response.json();
  };
  const send = (event: Record<string, unknown>) => channel?.readyState === "open" && channel.send(JSON.stringify(event));
  /** 음성 모델에게만 건네는 말. 그대로 읽지 않는다. */
  const tell = (content: string) => send({ type: "session.instructions.append", content, delegation_id: null });

  // ------------------------------------------------------------ 소리
  const context = new AudioContext();
  const meter = (stream: MediaStream) => {
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(analyser);
    const data = new Float32Array(analyser.fftSize);
    return () => {
      analyser.getFloatTimeDomainData(data);
      return Math.sqrt(data.reduce((sum, v) => sum + v * v, 0) / data.length);
    };
  };
  /** 마이크에 들리지 않을 만큼 작은 신호를 섞는다. 소리가 전혀 오지 않으면 음성 세션의 시간이 흐르지 않아 Harper가 먼저 인사하지 못한다. */
  const awake = (stream: MediaStream) => {
    const out = context.createMediaStreamDestination();
    const hum = context.createOscillator();
    const low = context.createGain();
    low.gain.value = 0.0003;
    hum.connect(low).connect(out);
    hum.start();
    context.createMediaStreamSource(stream).connect(out);
    return out.stream;
  };
  let inLevel: (() => number) | null = null;
  let outLevel: (() => number) | null = null;

  // ------------------------------------------------------------ 나눈 말
  const add = (who: Turn["who"], delta: string) => {
    const last = turns.at(-1);
    const now = Date.now();
    if (last?.who === who) last.text += now - deltaAt > 1_500 && !/\s$/.test(last.text) && !/^\s/.test(delta) ? ` ${delta}` : delta;
    else if (!delta.trim()) return;
    else turns.push({ who, text: delta.trimStart(), at: new Date(now).toISOString() });
    deltaAt = now;
  };

  const report = async () => {
    // 마지막 말은 아직 이어지는 중일 수 있어, 그 말부터 다시 보내 갈아 끼운다.
    const from = Math.max(0, sent - 1);
    const count = turns.length;
    const answer = await post({ action: "report", from: known ? base + from : Number.MAX_SAFE_INTEGER, turns: known ? turns.slice(from) : [], live: everLive });
    if (answer.over) return stop();
    if (!known) base = answer.said;
    else sent = count;
    known = true;
    plan = { minutes: answer.minutes, limit: answer.limit, startedAt: answer.startedAt ? new Date(answer.startedAt).getTime() : 0 };
    const came = answer.here.filter((name: string) => !here.includes(name));
    if (here.length && !answer.here.length) emptySince = Date.now();
    if (answer.here.length) emptySince = 0;
    here = answer.here;
    if (came.length && everLive) {
      heardAt = Date.now();
      tell(`${came.join(", ")} just came into the meeting. If nobody has answered you yet, greet them and open the call now.`);
      if (!turns.some((t) => t.who === "them")) send({ type: "session.commentary.append", content: "Someone has just joined. Greet them and open the call.", delegation_id: null });
    }
  };

  // ------------------------------------------------------------ 음성 세션
  const disconnect = () => {
    if (seconds) void post({ action: "usage", seconds }).catch(() => {});
    seconds = 0;
    for (const x of [channel, peer]) {
      if (!x) continue;
      (x as any).onclose = (x as any).onmessage = (x as any).onconnectionstatechange = null;
      x.close();
    }
    channel = peer = null;
    outLevel = null;
  };

  const lost = (why: string) => {
    if (stopped || connecting) return;
    console.warn("[call] session lost:", why);
    disconnect();
    if (hangupAt) return once("finished");
    void connect();
  };

  const onEvent = (event: any) => {
    const now = Date.now();
    if (event.type === "session.input_transcript.delta" && event.delta) {
      heardAt = now;
      add("them", event.delta);
    } else if (event.type === "session.output_transcript.delta" && event.delta) {
      playsUntil = Math.max(playsUntil, now) + event.delta.length * 140;
      add("harper", event.delta);
    } else if (event.type === "session.usage.updated" || event.type === "session.closed") {
      seconds = event.usage?.seconds ?? seconds;
      if (event.type === "session.closed") lost("closed by the provider");
    } else if (event.type === "error") console.error("[call]", JSON.stringify(event.error));
    else if (event.type === "response.event") {
      const inner = event.event ?? {};
      if (inner.type === "response.output_item.done" && inner.item?.type === "function_call" && inner.item.name === "end_call") calls.set(inner.item.call_id, false);
      if (inner.type === "response.completed") {
        if (inner.response?.usage) void post({ action: "usage", usage: inner.response.usage }).catch(() => {});
        for (const [id, answered] of calls) {
          if (answered) continue;
          calls.set(id, true);
          hangupAt ||= now;
          send({ type: "response.item.create", item: { type: "function_call_output", call_id: id, output: "The line closes once both sides have been quiet for a few seconds. Until then the call is still connected." } });
          send({ type: "response.create" });
        }
      }
    }
  };

  const connect = async () => {
    if (connecting || stopped) return;
    connecting = true;
    while (!stopped) {
      try {
        // 다시 이을 때 Harper가 읽을 대화가 서버에 있어야 한다.
        await report();
        if (stopped) break;
        await open();
        failures = 0;
        everLive = true;
        heardAt = Date.now();
        break;
      } catch (error) {
        console.error("[call] could not connect:", error);
        disconnect();
        failures += 1;
        if (failures >= 4) {
          connecting = false;
          return once(everLive ? "connection_lost" : "could_not_join");
        }
        await new Promise((r) => setTimeout(r, 1_500 * failures));
      }
    }
    connecting = false;
    void report().catch(() => {});
  };

  const open = async () => {
    const resumed = base + turns.length > 0;
    const pc = (peer = new RTCPeerConnection());
    pc.ontrack = ({ streams, track }) => {
      const stream = streams[0] ?? new MediaStream([track]);
      audio.srcObject = stream;
      void audio.play().catch((error) => console.warn("[call] play:", error));
      outLevel = meter(stream);
    };
    const heard = context.state === "running" ? voice! : microphone!;
    heard.getAudioTracks().forEach((track) => pc.addTrack(track, heard));
    const dc = (channel = pc.createDataChannel("oai-events"));
    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timed out")), 15_000);
      dc.onmessage = ({ data }) => {
        const event = JSON.parse(String(data));
        if (event.type === "session.started") {
          clearTimeout(timer);
          resolve();
        } else onEvent(event);
      };
      dc.onclose = () => {
        reject(new Error("data channel closed"));
        lost("data channel closed");
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState !== "failed" && pc.connectionState !== "closed") return;
        reject(new Error(pc.connectionState));
        lost(pc.connectionState);
      };
    });
    ready.catch(() => {});
    await pc.setLocalDescription(await pc.createOffer());
    if (pc.iceGatheringState !== "complete")
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 3_000);
        pc.onicegatheringstatechange = () => pc.iceGatheringState === "complete" && (clearTimeout(timer), resolve());
      });
    const { sdp } = await post({ action: "session", sdp: pc.localDescription!.sdp });
    await pc.setRemoteDescription({ type: "answer", sdp });
    await ready;
    if (here.length) tell(`In the meeting with you: ${here.join(", ")}.`);
    send({ type: "session.commentary.append", content: resumed ? "You are connected again. Say briefly that the line dropped and go on." : "The call is connected. Greet them and open the call.", delegation_id: null });
  };

  // ------------------------------------------------------------ 끝
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(reporter);
    clearInterval(watcher);
    send({ type: "session.close" });
    disconnect();
    microphone?.getTracks().forEach((track) => track.stop());
    void context.close();
    onSpeaking(false);
  };
  const end = async (reason: Reason) => {
    if (stopped) return;
    for (const wait of [0, 1_000, 3_000]) {
      await new Promise((r) => setTimeout(r, wait));
      try {
        if (known) await report();
        if (stopped) return;
        await post({ action: "end", reason });
        break;
      } catch (error) {
        console.error("[call] could not close:", error);
      }
    }
    stop();
  };

  let ending = false;
  const once = (reason: Reason) => {
    if (ending) return;
    ending = true;
    void end(reason);
  };

  const watch = () => {
    const now = Date.now();
    const hears = inLevel ? inLevel() > HEARD : false;
    heardFor = hears ? heardFor + 100 : 0;
    if (heardFor >= 300) heardAt = now;
    const speaks = outLevel ? outLevel() > 0.005 : false;
    if (speaks) spokeAt = now;
    onSpeaking(now - spokeAt < 350);

    if (!everLive) {
      if (known && microphone && !connecting && (here.length || heardFor >= 300 || now - began > START_ANYWAY_MS)) void connect();
      return;
    }
    const quietSince = Math.max(heardAt, spokeAt, context.state === "running" ? 0 : playsUntil);
    if (hangupAt && ((now - hangupAt > HANGUP_QUIET_MS && now - quietSince > HANGUP_QUIET_MS) || now - hangupAt > HANGUP_AT_MOST_MS)) return once("finished");
    if (emptySince && now - emptySince > EMPTY_MS) return once("they_left");
    if (now - heardAt > (here.length || turns.some((t) => t.who === "them") ? SILENT_MS : SILENT_ALONE_MS)) return once("they_left");

    const minutes = plan.startedAt ? (now - plan.startedAt) / 60_000 : 0;
    const note = (id: string, at: number, text: string) => {
      if (minutes < at || told.has(id)) return;
      told.add(id);
      tell(text);
    };
    note("soon", plan.minutes * 0.8, `About ${Math.max(1, Math.round(plan.minutes * 0.2))} of the planned ${plan.minutes} minutes are left. Use them for what matters most.`);
    note("up", plan.minutes, "The planned time is up. Bring the call to its close, unless they clearly want to go on for a little.");
    note("last", plan.limit - 1.5, "The line closes in one minute. Say goodbye now.");
    if (minutes > plan.limit) once("time_limit");
  };

  const reporter = setInterval(() => void report().catch((error) => console.warn("[call] report:", error)), REPORT_MS);
  const watcher = setInterval(watch, 100);

  void (async () => {
    try {
      microphone = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (stopped) return microphone.getTracks().forEach((track) => track.stop());
      void context.resume();
      inLevel = meter(microphone);
      voice = awake(microphone);
      await report();
    } catch (error) {
      console.error("[call] could not start:", error);
      once("could_not_join");
    }
  })();

  return stop;
}
