import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { Camera, Flashlight, Keyboard, X } from 'lucide-react';

interface BarcodeScannerModalProps {
  isOpen: boolean;
  title?: string;
  subtitle?: string;
  continuous?: boolean;
  onDetected: (code: string) => void;
  onClose: () => void;
}

interface NativeBarcodeDetector {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

type NativeBarcodeDetectorCtor = new (opts?: {
  formats?: string[];
}) => NativeBarcodeDetector;

function playBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 1046;
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.11);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 250);
  } catch {
    // Ignore audio context restriction errors
  }
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  isOpen,
  title = 'Scan Barcode',
  subtitle = 'Point camera at an EAN-13, UPC, or Code 128 barcode',
  continuous = false,
  onDetected,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const zxingControlsRef = useRef<{ stop: () => void } | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScanRef = useRef<{ code: string; time: number }>({
    code: '',
    time: 0,
  });
  const onDetectedRef = useRef(onDetected);
  const onCloseRef = useRef(onClose);
  onDetectedRef.current = onDetected;
  onCloseRef.current = onClose;

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [lastScannedBanner, setLastScannedBanner] = useState<string | null>(
    null
  );
  const [scanCount, setScanCount] = useState(0);

  const stopAllCameraStreams = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (zxingControlsRef.current) {
      try {
        zxingControlsRef.current.stop();
      } catch {
        // Ignore stop errors
      }
      zxingControlsRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const emitBarcode = useCallback(
    (rawCode: string) => {
      const code = rawCode.trim();
      if (!code) return;
      const now = Date.now();
      if (
        lastScanRef.current.code === code &&
        now - lastScanRef.current.time < 1500
      ) {
        return;
      }
      lastScanRef.current = { code, time: now };
      playBeep();
      try {
        navigator.vibrate?.(60);
      } catch {
        // Ignore vibrate failure
      }
      setLastScannedBanner(code);
      setScanCount((c) => c + 1);
      onDetectedRef.current(code);
      if (!continuous) {
        stopAllCameraStreams();
        onCloseRef.current();
      }
    },
    [continuous, stopAllCameraStreams]
  );

  useEffect(() => {
    if (!isOpen) {
      stopAllCameraStreams();
      setCameraError(null);
      setTorchOn(false);
      setTorchSupported(false);
      setLastScannedBanner(null);
      setScanCount(0);
      setManualCode('');
      return;
    }

    let cancelled = false;

    const startScanner = async () => {
      setCameraError(null);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraError(
          'Camera access requires a secure browser context with a connected camera. Enter the barcode below instead.'
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const videoTrack = stream.getVideoTracks()[0];
        const caps = videoTrack?.getCapabilities?.() as
          | { torch?: boolean }
          | undefined;
        setTorchSupported(Boolean(caps?.torch));

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        const BarcodeDetectorGlobal = (
          window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor }
        ).BarcodeDetector;

        if (BarcodeDetectorGlobal) {
          const detector = new BarcodeDetectorGlobal({
            formats: [
              'ean_13',
              'ean_8',
              'upc_a',
              'upc_e',
              'code_128',
              'qr_code',
            ],
          });

          const tick = async () => {
            if (cancelled) return;
            const video = videoRef.current;
            if (video && video.readyState >= 2) {
              try {
                const hits = await detector.detect(video);
                const val = hits[0]?.rawValue;
                if (val) {
                  emitBarcode(val);
                }
              } catch {
                // Continue polling on transient frame decode error
              }
            }
            if (!cancelled) {
              rafRef.current = requestAnimationFrame(() => {
                void tick();
              });
            }
          };

          rafRef.current = requestAnimationFrame(() => {
            void tick();
          });
        } else if (videoRef.current) {
          const reader = new BrowserMultiFormatReader();
          const controls = await reader.decodeFromStream(
            stream,
            videoRef.current,
            (result) => {
              if (cancelled || !result) return;
              emitBarcode(result.getText());
            }
          );
          if (cancelled) {
            controls.stop();
          } else {
            zxingControlsRef.current = controls;
          }
        }
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError(
            'Camera permission was denied. Allow camera access in browser settings or enter the barcode below.'
          );
        } else {
          setCameraError(
            'No usable camera found on this device. You can type or scan with a USB/Bluetooth barcode scanner below.'
          );
        }
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      stopAllCameraStreams();
    };
  }, [isOpen, emitBarcode, stopAllCameraStreams]);

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualCode.trim();
    if (!trimmed) return;
    emitBarcode(trimmed);
    setManualCode('');
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xl p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="barcode-scanner-title"
    >
      <div className="w-full max-w-md max-h-[90dvh] flex flex-col rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Camera className="h-4 w-4 text-[#0A84FF] shrink-0" />
            <div className="min-w-0">
              <h2
                id="barcode-scanner-title"
                className="text-sm font-semibold text-white truncate"
              >
                {title}
              </h2>
              <p className="text-[11px] text-[#86868B] truncate">{subtitle}</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {torchSupported && !cameraError && (
              <button
                type="button"
                onClick={handleToggleTorch}
                aria-label={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
                className={`rounded-full p-1.5 border transition-colors ${
                  torchOn
                    ? 'bg-[#FF9F0A]/20 border-[#FF9F0A] text-[#FF9F0A]'
                    : 'border-white/[0.12] text-[#A1A1A6] hover:text-white'
                }`}
              >
                <Flashlight className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                stopAllCameraStreams();
                onClose();
              }}
              aria-label="Close barcode scanner"
              className="rounded-full p-1.5 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {cameraError ? (
            <div className="rounded-2xl border border-[#FF9F0A]/30 bg-[#FF9F0A]/10 p-4 text-xs text-[#F5F5F7] space-y-1">
              <p className="font-semibold text-[#FF9F0A]">Camera unavailable</p>
              <p className="text-[#A1A1A6] leading-relaxed">{cameraError}</p>
            </div>
          ) : (
            <div className="relative rounded-2xl overflow-hidden bg-black border border-white/[0.1] aspect-[4/3]">
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full h-full object-cover"
              />
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-3/4 h-28 rounded-xl border-2 border-[#0A84FF]/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
              </div>
              {continuous && scanCount > 0 && (
                <div className="absolute bottom-2.5 left-2.5 right-2.5 rounded-xl bg-black/80 backdrop-blur px-3 py-1.5 flex items-center justify-between text-xs">
                  <span className="text-[#30D158] font-medium truncate">
                    Scanned: {lastScannedBanner}
                  </span>
                  <span className="font-mono text-white shrink-0 ml-2">
                    {scanCount} {scanCount === 1 ? 'scan' : 'scans'}
                  </span>
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleManualSubmit} className="space-y-2">
            <label
              htmlFor="manual-barcode-input"
              className="flex items-center gap-1.5 text-xs font-medium text-[#A1A1A6]"
            >
              <Keyboard className="h-3.5 w-3.5" />
              Enter Barcode Manually
            </label>
            <div className="flex gap-2">
              <input
                id="manual-barcode-input"
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="e.g. 6161101120014"
                className="flex-1 min-h-[42px] rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2 text-sm font-mono text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
              />
              <button
                type="submit"
                className="min-h-[42px] rounded-xl bg-[#0A84FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0077ED] whitespace-nowrap"
              >
                Use Code
              </button>
            </div>
          </form>
        </div>

        <div className="px-5 py-3.5 border-t border-white/[0.08] bg-[#1C1C1E] flex justify-end shrink-0">
          <button
            type="button"
            onClick={() => {
              stopAllCameraStreams();
              onClose();
            }}
            className="min-h-[40px] rounded-xl border border-white/[0.12] px-4 py-2 text-xs font-medium text-white hover:bg-white/[0.08]"
          >
            {continuous ? 'Done Scanning' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>
  );
};
