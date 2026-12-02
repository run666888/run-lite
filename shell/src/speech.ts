type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
};

type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  const host = window as Window & { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return host.SpeechRecognition || host.webkitSpeechRecognition || null;
}

export function canListen() {
  // Electron 自带的 Chromium 不含语音服务，调起来只会等一个 network 错误。
  if (typeof navigator !== "undefined" && /Electron/i.test(navigator.userAgent)) return false;
  return recognitionCtor() != null;
}

export function canSpeak() {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function speechError(code: string) {
  if (code === "not-allowed" || code === "service-not-allowed") return "没有麦克风权限。";
  if (code === "network") return "语音识别连不上。";
  if (code === "no-speech") return "";
  if (code === "audio-capture") return "没有找到麦克风。";
  return "语音识别没有开始。";
}

export function startListening(onText: (text: string) => void, onEnd: (error?: string) => void) {
  const Ctor = recognitionCtor();
  if (!Ctor) {
    onEnd("unsupported");
    return { stop() {} };
  }
  const rec = new Ctor();
  rec.lang = "zh-CN";
  rec.continuous = true;
  rec.interimResults = true;
  let stopped = false;
  rec.onresult = (event) => {
    let text = "";
    for (let index = 0; index < event.results.length; index += 1) {
      text += event.results[index]?.[0]?.transcript ?? "";
    }
    onText(text.trim());
  };
  rec.onerror = (event) => {
    if (stopped) return;
    stopped = true;
    onEnd(event.error || "error");
  };
  rec.onend = () => {
    if (stopped) return;
    stopped = true;
    onEnd();
  };
  try {
    rec.start();
  } catch {
    onEnd("error");
    return { stop() {} };
  }
  return {
    stop() {
      stopped = true;
      try {
        rec.stop();
      } catch {
        // 已经停了
      }
    },
  };
}

export function speakText(text: string, onEnd: () => void) {
  if (!canSpeak()) {
    onEnd();
    return;
  }
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text.replace(/[#>*_`[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 3500));
  utter.lang = "zh-CN";
  utter.onend = onEnd;
  utter.onerror = onEnd;
  window.speechSynthesis.speak(utter);
}

export function stopSpeaking() {
  if (canSpeak()) window.speechSynthesis.cancel();
}
