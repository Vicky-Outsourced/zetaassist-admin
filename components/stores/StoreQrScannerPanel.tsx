'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, CameraOff, CheckCircle2, QrCode } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { ErrorBanner, FormField, INPUT_CLASS, PrimaryButton, SecondaryButton } from '@/components/ui/Primitives';
import { CANONICAL_STORE_QR_ORIGIN, STORE_QR_PATH_PREFIX } from '@/lib/services/store-qr';

export interface ValidatedQrSelection {
  identifier: string;
  canonicalUrl: string;
}

interface QrValidationApiResponse {
  valid: boolean;
  identifier: string | null;
  canonicalUrl: string | null;
  available: boolean;
  assignedStore: { id: string; name: string; code: string } | null;
  error: string | null;
}

interface StoreQrScannerPanelProps {
  initialUrl?: string;
  excludeStoreId?: string;
  allowIdentifierInManualInput?: boolean;
  validatedSelection: ValidatedQrSelection | null;
  onValidated: (selection: ValidatedQrSelection) => void;
  onClear?: () => void;
}

export function StoreQrScannerPanel({
  initialUrl = '',
  excludeStoreId,
  allowIdentifierInManualInput = false,
  validatedSelection,
  onValidated,
  onClear,
}: StoreQrScannerPanelProps) {
  const [manualInput, setManualInput] = useState(initialUrl);
  const [validating, setValidating] = useState(false);
  const [validationError, setValidationError] = useState('');

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const validateValue = useCallback(
    async (rawValue: string, forceUrlParam: boolean) => {
      const trimmed = rawValue.trim();
      if (!trimmed) {
        setValidationError('Enter or scan a Store QR URL before validating.');
        return;
      }

      setValidating(true);
      setValidationError('');
      try {
        const qs = new URLSearchParams();
        if (forceUrlParam || !allowIdentifierInManualInput) {
          qs.set('qrUrl', trimmed);
        } else {
          qs.set('qrIdentifier', trimmed);
        }
        if (excludeStoreId) {
          qs.set('excludeStoreId', excludeStoreId);
        }

        const res = await apiFetch<QrValidationApiResponse>(
          `/api/v1/admin/stores?${qs.toString()}`
        );

        if (!res.valid || !res.identifier || !res.canonicalUrl) {
          setValidationError(res.error || 'The QR URL format is invalid.');
          return;
        }

        if (!res.available) {
          setValidationError(
            res.error ||
              (res.assignedStore
                ? `This QR identifier is already assigned to ${res.assignedStore.name} (${res.assignedStore.code}).`
                : 'This QR identifier is already assigned to another store.')
          );
          return;
        }

        setManualInput(res.canonicalUrl);
        onValidated({
          identifier: res.identifier,
          canonicalUrl: res.canonicalUrl,
        });
      } catch (err) {
        setValidationError(err instanceof Error ? err.message : 'Unable to validate QR URL.');
      } finally {
        setValidating(false);
      }
    },
    [allowIdentifierInManualInput, excludeStoreId, onValidated]
  );

  const startCameraScan = async () => {
    setCameraError('');
    setValidationError('');

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setCameraError(
        'Camera scanning is not supported in this browser or context. Use the manual QR URL entry below.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);

      window.setTimeout(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        void video.play().catch(() => {});

        const scanFrame = () => {
          const v = videoRef.current;
          const canvas = canvasRef.current;
          if (!v || !canvas || !streamRef.current) return;

          if (v.readyState === v.HAVE_ENOUGH_DATA && v.videoWidth > 0 && v.videoHeight > 0) {
            canvas.width = v.videoWidth;
            canvas.height = v.videoHeight;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
              const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
                inversionAttempts: 'dontInvert',
              });
              if (decoded && decoded.data) {
                stopCamera();
                setManualInput(decoded.data);
                void validateValue(decoded.data, true);
                return;
              }
            }
          }
          rafRef.current = window.requestAnimationFrame(scanFrame);
        };

        rafRef.current = window.requestAnimationFrame(scanFrame);
      }, 50);
    } catch (err) {
      stopCamera();
      const message =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Camera permission was denied. Allow camera access or paste the full Store QR URL below.'
          : err instanceof DOMException && err.name === 'NotFoundError'
            ? 'No camera device was detected. Paste the full Store QR URL manually below.'
            : 'Unable to start camera scanner. Paste the full Store QR URL manually below.';
      setCameraError(message);
    }
  };

  return (
    <div className="space-y-5">
      {/* Camera QR Scanner */}
      <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Camera QR Scanner</h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Scan a pre-generated Store QR label ({CANONICAL_STORE_QR_ORIGIN}
              {STORE_QR_PATH_PREFIX}&#123;identifier&#125;).
            </p>
          </div>
          {cameraActive ? (
            <SecondaryButton onClick={stopCamera}>
              <CameraOff className="w-4 h-4" />
              Stop Camera
            </SecondaryButton>
          ) : (
            <SecondaryButton onClick={() => void startCameraScan()} disabled={validating}>
              <Camera className="w-4 h-4" />
              Start Camera Scan
            </SecondaryButton>
          )}
        </div>

        {cameraError && <ErrorBanner message={cameraError} />}

        {cameraActive && (
          <div className="relative bg-slate-900 rounded-md overflow-hidden border border-slate-300 max-w-md">
            <video
              ref={videoRef}
              playsInline
              muted
              className="w-full h-56 object-cover"
            />
            <canvas ref={canvasRef} className="hidden" />
            <div className="px-3 py-2 bg-slate-950/80 text-xs text-slate-200">
              Position the pre-printed Store QR code clearly inside the camera frame.
            </div>
          </div>
        )}
      </div>

      {/* Manual QR URL Entry Fallback */}
      <div className="space-y-3">
        <FormField
          label={allowIdentifierInManualInput ? 'Store QR URL or Identifier' : 'Manual Store QR URL'}
          required
          hint={
            allowIdentifierInManualInput
              ? `Enter ${CANONICAL_STORE_QR_ORIGIN}${STORE_QR_PATH_PREFIX}{identifier} or the identifier string.`
              : `Paste the full pre-generated URL, e.g. ${CANONICAL_STORE_QR_ORIGIN}${STORE_QR_PATH_PREFIX}k3FmuC7bhKud7WZ`
          }
        >
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={manualInput}
              onChange={(e) => {
                setManualInput(e.target.value);
                setValidationError('');
                if (validatedSelection && onClear) {
                  onClear();
                }
              }}
              placeholder={`${CANONICAL_STORE_QR_ORIGIN}${STORE_QR_PATH_PREFIX}k3FmuC7bhKud7WZ`}
              className={`${INPUT_CLASS} font-mono`}
            />
            <PrimaryButton
              onClick={() => void validateValue(manualInput, false)}
              disabled={validating || !manualInput.trim()}
            >
              <QrCode className="w-4 h-4" />
              {validating ? 'Validating...' : 'Validate QR'}
            </PrimaryButton>
          </div>
        </FormField>

        {validationError && <ErrorBanner message={validationError} />}

        {validatedSelection && !validationError && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-md">
            <div className="flex items-start gap-2.5 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="min-w-0 text-xs">
                <p className="font-semibold text-emerald-900">QR Identifier Validated & Available</p>
                <p className="mt-1 text-slate-700">
                  Identifier:{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {validatedSelection.identifier}
                  </span>
                </p>
                <p className="mt-0.5 text-slate-600 truncate">
                  URL: <span className="font-mono">{validatedSelection.canonicalUrl}</span>
                </p>
              </div>
            </div>
            {onClear && (
              <SecondaryButton onClick={onClear} className="text-xs py-1.5 px-3">
                Change QR
              </SecondaryButton>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
