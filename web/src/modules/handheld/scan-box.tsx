import { Camera, Keyboard, ScanLine, X } from "lucide-react";
import { useContext, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui";
import { InHandheld } from "./context";
import { signal } from "./feedback";
import { TxError, useTransaction } from "./transaction";
import { TextInput } from "./ui";

/**
 * Scan input for industrial handhelds. Zebra / Honeywell scanners in
 * keyboard-wedge mode type the code and press Enter, so the field stays
 * focused with the soft keyboard hidden (inputMode="none"). "Can't scan" is the
 * backup for a damaged label (user decision 2026-12-28): the whole code is typed
 * with a reason, kept in the audit trail before the code is used. `search` = a
 * field that also looks things up by words, without a reason. "Camera" uses the
 * device camera where the browser supports barcode detection (HTTPS or localhost).
 */

/** Keys this far apart on average come from a person; a scanner sends a whole code in a moment, also on a slow device. */
const BY_HAND_MS = 150;
export function ScanBox({ label, placeholder, onScan, busy, autoFocus = true, search = false }: { label: string; placeholder: string; onScan: (code: string) => void; busy?: boolean; autoFocus?: boolean; search?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const id = useId();
  const [value, setValue] = useState("");
  const [typing, setTyping] = useState(false);
  const [camera, setCamera] = useState(false);
  const [reason, setReason] = useState("");
  const [byHand, setByHand] = useState(false);
  const strict = useContext(InHandheld) && !search;
  const tx = useTransaction();
  const keys = useRef({ first: 0, last: 0, count: 0 });

  // Keep focus on the scan field (a scanner types into whatever is focused).
  useEffect(() => {
    if (!autoFocus || camera) return;
    const t = setInterval(() => {
      const active = document.activeElement;
      if (ref.current && active !== ref.current && (active === document.body || active === null)) ref.current.focus({ preventScroll: true });
    }, 700);
    ref.current?.focus({ preventScroll: true });
    return () => clearInterval(t);
  }, [autoFocus, camera]);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const code = value.trim();
    if (!code || busy || tx.busy) return;
    const { first, last, count } = keys.current;
    const slow = count > 3 && (last - first) / (count - 1) > BY_HAND_MS;
    if (strict && !typing && slow) {
      setByHand(true);
      setTyping(true);
      // Scanning again replaces it.
      return ref.current?.select();
    }
    // It was a slow scan after all, and this one is quick: use it.
    const rescanned = byHand && !reason.trim() && !slow;
    if (rescanned) stopTyping();
    else if (strict && typing) {
      if (!reason.trim()) return;
      return void tx.run("/shopfloor/handheld/typed", { field: label, code, reason }, () => {
        stopTyping();
        onScan(code);
      });
    }
    setValue("");
    onScan(code);
  };
  const stopTyping = () => {
    setTyping(false);
    setByHand(false);
    setValue("");
    setReason("");
    tx.clear();
  };

  return (
    <div>
      <form onSubmit={submit} className="card card-border border-edge bg-base-100 p-4 shadow-xs">
        <label htmlFor={id} className="mb-2 flex items-center gap-2 text-base font-semibold">
          <ScanLine className="size-6 text-action" /> {label}
        </label>
        <input
          id={id}
          ref={ref}
          value={value}
          onChange={(e) => {
            // When the key came, not when the page got to it: a busy page must not make a scan look slow.
            const now = e.timeStamp;
            keys.current = value && e.target.value.length > 1 ? { ...keys.current, last: now, count: keys.current.count + 1 } : { first: now, last: now, count: 1 };
            setValue(e.target.value);
          }}
          inputMode={typing ? "text" : "none"}
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={placeholder}
          disabled={busy || tx.busy}
          className="input h-14 w-full text-xl font-semibold tracking-wide"
        />
        {strict && typing && (
          <div className="mt-3 space-y-3">
            <p className="text-base">{byHand ? "This looks typed, not scanned." : "Type the whole code on the label."} Your name and the reason are recorded.</p>
            <TextInput label="Why can't it be scanned?" value={reason} onChange={setReason} />
            <TxError tx={tx} onRetry={() => submit()} />
          </div>
        )}
        <div className="mt-3 grid grid-cols-[1.35fr_1.25fr_1fr] gap-2 *:px-2">
          <Button
            size="lg"
            onClick={() => {
              if (typing) stopTyping();
              else setTyping(true);
              setTimeout(() => ref.current?.focus(), 50);
            }}
            icon={<Keyboard className="size-5" />}
          >
            {strict ? (typing ? "Cancel" : "Can't scan") : typing ? "Hide" : "Type"}
          </Button>
          <Button size="lg" onClick={() => setCamera(true)} icon={<Camera className="size-5" />}>
            Camera
          </Button>
          <Button size="lg" variant="primary" type="submit" disabled={!value.trim() || busy || (strict && typing && !reason.trim())} loading={busy || tx.busy}>
            OK
          </Button>
        </div>
      </form>
      {camera && (
        <CameraScanner
          onClose={() => setCamera(false)}
          onCode={(c) => {
            setCamera(false);
            signal(true);
            onScan(c);
          }}
        />
      )}
    </div>
  );
}

interface DetectorLike {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}

function CameraScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  // The camera starts once, whatever the screen behind it does.
  const found = useRef(onCode);
  found.current = onCode;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let stop = false;
    const Detector = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => DetectorLike }).BarcodeDetector;
    if (!Detector) {
      setError("Camera scanning isn't supported by this browser. Use the scanner trigger or type the code.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("The camera is only available over HTTPS. Use the scanner trigger or type the code.");
      return;
    }
    const detector = new Detector({ formats: ["code_128", "qr_code", "code_39", "ean_13", "data_matrix"] });
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment" } })
      .then(async (s) => {
        stream = s;
        if (stop) return s.getTracks().forEach((t) => t.stop());
        if (!video.current) return;
        video.current.srcObject = s;
        await video.current.play();
        const tick = async () => {
          if (stop || !video.current) return;
          try {
            const codes = await detector.detect(video.current);
            if (codes[0]?.rawValue) return found.current(codes[0].rawValue.trim());
          } catch {
            /* keep trying */
          }
          setTimeout(tick, 250);
        };
        void tick();
      })
      .catch(() => setError("Camera permission was refused. Use the scanner trigger or type the code."));
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-neutral">
      <div className="flex items-center justify-between p-3 text-neutral-content">
        <span className="text-lg font-semibold">Point the camera at the barcode</span>
        <button onClick={onClose} className="btn btn-ghost btn-circle size-12" aria-label="Close camera">
          <X className="size-7" />
        </button>
      </div>
      {error ? (
        <div className="m-4 rounded-box bg-base-100 p-4 text-base text-base-content">{error}</div>
      ) : (
        <video ref={video} className="min-h-0 flex-1 object-cover" playsInline muted />
      )}
    </div>
  );
}
