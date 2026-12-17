import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Image as ImageIcon,
  MapPin,
  Clock,
  RefreshCw,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  X,
  SwitchCamera,
  Loader2,
} from 'lucide-react';
import { AttendanceSettings, User } from '../../types';
import { api } from '../../services/api';
import {
  calculateDistanceMeters,
  formatJakartaDateTimeFromEpoch,
  renderWatermarkedAttendancePhoto,
  reverseGeocodeLocation,
} from '../../utils/attendanceWatermark';
import { getCurrentTimeWIB, getTodayDateString } from '../../utils/dateUtils';

interface AttendanceCameraModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User;
  workMode: 'WFO' | 'WFH' | 'WFA';
  officeLocation: AttendanceSettings['officeLocation'];
  title?: string;
  onConfirm: (payload: {
    photoUrl: string;
    coordinates: { lat: number; lng: number };
    locationLabel: string;
    serverDate: string;
    serverTime: string;
  }) => Promise<void> | void;
}

interface GpsState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  lat?: number;
  lng?: number;
  accuracy?: number;
  distanceMeters?: number;
  locationLabel: string;
  error?: string;
}

interface CapturedPhotoState {
  file: File;
  previewUrl: string;
  source: 'camera' | 'gallery';
  serverDate: string;
  serverTime: string;
}

export const AttendanceCameraModal: React.FC<AttendanceCameraModalProps> = ({
  isOpen,
  onClose,
  user,
  workMode,
  officeLocation,
  title = 'Foto Presensi Check-In',
  onConfirm,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraStatus, setCameraStatus] = useState<'idle' | 'starting' | 'active' | 'error'>('idle');
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [serverOffsetMs, setServerOffsetMs] = useState<number>(0);
  const [isServerSynced, setIsServerSynced] = useState<boolean>(false);
  const [liveServerClock, setLiveServerClock] = useState<{ date: string; time: string }>({
    date: getTodayDateString(),
    time: getCurrentTimeWIB(),
  });

  const [gps, setGps] = useState<GpsState>({
    status: 'idle',
    locationLabel: workMode === 'WFO' ? officeLocation.name : 'Mendeteksi lokasi...',
  });

  const [captured, setCaptured] = useState<CapturedPhotoState | null>(null);
  const [isProcessingImage, setIsProcessingImage] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => {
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

  const syncServerTime = useCallback(async (): Promise<{
    date: string;
    time: string;
    synced: boolean;
  }> => {
    const reqStart = Date.now();
    try {
      const res = await api.getServerTime();
      const reqEnd = Date.now();
      if (res.success && typeof res.epochMs === 'number') {
        const midpoint = Math.round((reqStart + reqEnd) / 2);
        const offset = res.epochMs - midpoint;
        setServerOffsetMs(offset);
        setIsServerSynced(true);
        const formatted = formatJakartaDateTimeFromEpoch(Date.now() + offset);
        setLiveServerClock(formatted);
        return { ...formatted, synced: true };
      }
    } catch {
      // Fallback to previously synced offset or local clock
    }
    const fallback = formatJakartaDateTimeFromEpoch(Date.now() + serverOffsetMs);
    setLiveServerClock(fallback);
    return { ...fallback, synced: isServerSynced };
  }, [isServerSynced, serverOffsetMs]);

  const detectLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setGps({
        status: 'error',
        locationLabel: officeLocation.name,
        error: 'Browser atau perangkat ini tidak mendukung GPS.',
      });
      return;
    }

    setGps(prev => ({
      ...prev,
      status: 'loading',
      error: undefined,
    }));

    navigator.geolocation.getCurrentPosition(
      async position => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        const accuracy = position.coords.accuracy;
        const distanceMeters = calculateDistanceMeters(
          lat,
          lng,
          officeLocation.lat,
          officeLocation.lng
        );

        const baseLabel =
          workMode === 'WFO' && distanceMeters <= officeLocation.radiusMeters
            ? officeLocation.name
            : workMode === 'WFO'
            ? `Di luar radius ${officeLocation.name}`
            : 'Lokasi WFH / WFA';

        setGps({
          status: 'ready',
          lat,
          lng,
          accuracy,
          distanceMeters,
          locationLabel: baseLabel,
        });

        const resolvedAddress = await reverseGeocodeLocation(lat, lng);
        if (resolvedAddress) {
          setGps(current => {
            if (current.status !== 'ready' || current.lat !== lat || current.lng !== lng) {
              return current;
            }
            const label =
              workMode === 'WFO' && distanceMeters <= officeLocation.radiusMeters
                ? `${officeLocation.name} · ${resolvedAddress}`
                : resolvedAddress;
            return { ...current, locationLabel: label };
          });
        }
      },
      error => {
        setGps({
          status: 'error',
          locationLabel: officeLocation.name,
          error:
            error.code === error.PERMISSION_DENIED
              ? 'Izin lokasi GPS ditolak. Aktifkan izin lokasi di browser lalu klik Muat Ulang GPS.'
              : error.code === error.TIMEOUT
              ? 'Deteksi GPS terlalu lama. Pastikan GPS aktif lalu coba lagi.'
              : 'Lokasi GPS belum dapat dideteksi. Pastikan GPS aktif lalu coba lagi.',
        });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  }, [officeLocation.lat, officeLocation.lng, officeLocation.name, officeLocation.radiusMeters, workMode]);

  const startCamera = useCallback(
    async (mode: 'user' | 'environment') => {
      stopCameraStream();
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraStatus('error');
        setCameraError(
          'Kamera langsung tidak tersedia pada browser/koneksi ini. Gunakan opsi Upload dari Galeri di bawah.'
        );
        return;
      }

      setCameraStatus('starting');
      setCameraError(null);

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 1280 },
            height: { ideal: 960 },
          },
          audio: false,
        });

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setCameraStatus('active');
      } catch (err: any) {
        stopCameraStream();
        setCameraStatus('error');
        const msg =
          err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
            ? 'Izin kamera ditolak browser. Izinkan akses kamera atau gunakan opsi Upload dari Galeri.'
            : err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError'
            ? 'Perangkat kamera tidak ditemukan. Anda tetap dapat mengunggah foto melalui Galeri.'
            : 'Kamera gagal dibuka dari aplikasi. Silakan coba lagi atau gunakan Upload dari Galeri.';
        setCameraError(msg);
      }
    },
    [stopCameraStream]
  );

  // Initialize camera, GPS, and server clock when modal opens
  useEffect(() => {
    if (!isOpen) {
      stopCameraStream();
      setCaptured(prev => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return null;
      });
      setSubmitError(null);
      setCameraError(null);
      setCameraStatus('idle');
      return;
    }

    void syncServerTime();
    detectLocation();
    void startCamera(facingMode);

    return () => {
      stopCameraStream();
    };
    // Only run open/close initialization when isOpen changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Live synced server clock ticker
  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setInterval(() => {
      setLiveServerClock(formatJakartaDateTimeFromEpoch(Date.now() + serverOffsetMs));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, serverOffsetMs]);

  const handleToggleFacingMode = () => {
    const nextMode = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(nextMode);
    if (!captured) {
      void startCamera(nextMode);
    }
  };

  const isOutOfWfoRadius =
    workMode === 'WFO' &&
    gps.status === 'ready' &&
    typeof gps.distanceMeters === 'number' &&
    gps.distanceMeters > officeLocation.radiusMeters;

  const buildWatermarkInfo = (serverNow: { date: string; time: string; synced: boolean }, source: 'camera' | 'gallery') => {
    const lat = gps.lat ?? officeLocation.lat;
    const lng = gps.lng ?? officeLocation.lng;
    return {
      userName: user.name,
      userNim: user.nim,
      userRole: user.role,
      workMode,
      source,
      serverDate: serverNow.date,
      serverTime: serverNow.time,
      isServerSynced: serverNow.synced,
      location: {
        lat,
        lng,
        accuracy: gps.accuracy,
        locationLabel: gps.locationLabel || officeLocation.name,
        distanceMeters: gps.distanceMeters,
      },
    };
  };

  const handleCaptureFromCamera = async () => {
    if (!videoRef.current || cameraStatus !== 'active') return;
    if (gps.status !== 'ready') {
      setSubmitError('Tunggu hingga lokasi GPS berhasil dideteksi sebelum mengambil foto.');
      return;
    }
    if (isOutOfWfoRadius) {
      setSubmitError(
        `Lokasi Anda sekitar ${Math.round(gps.distanceMeters || 0)} m dari ${officeLocation.name} (maksimal ${officeLocation.radiusMeters} m untuk mode WFO).`
      );
      return;
    }

    setSubmitError(null);
    setIsProcessingImage(true);
    try {
      const serverNow = await syncServerTime();
      const watermarked = await renderWatermarkedAttendancePhoto(
        videoRef.current,
        buildWatermarkInfo(serverNow, 'camera'),
        { mirrorHorizontal: facingMode === 'user' }
      );
      stopCameraStream();
      setCaptured(prev => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return {
          file: watermarked.file,
          previewUrl: watermarked.previewUrl,
          source: 'camera',
          serverDate: serverNow.date,
          serverTime: serverNow.time,
        };
      });
    } catch (error: any) {
      setSubmitError(error?.message || 'Gagal mengambil foto dari kamera.');
    } finally {
      setIsProcessingImage(false);
    }
  };

  const handleGallerySelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';

    if (!file.type.startsWith('image/')) {
      setSubmitError('File yang dipilih harus berupa gambar (JPG, PNG, WEBP).');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setSubmitError('Ukuran file gambar terlalu besar (maksimal 15 MB).');
      return;
    }
    if (gps.status !== 'ready') {
      setSubmitError('Deteksi lokasi GPS wajib selesai terlebih dahulu agar watermark akurat.');
      return;
    }
    if (isOutOfWfoRadius) {
      setSubmitError(
        `Lokasi Anda sekitar ${Math.round(gps.distanceMeters || 0)} m dari ${officeLocation.name} (maksimal ${officeLocation.radiusMeters} m untuk mode WFO).`
      );
      return;
    }

    setSubmitError(null);
    setIsProcessingImage(true);
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('Gambar dari galeri tidak dapat dibaca.'));
        element.src = objectUrl;
      });
      const serverNow = await syncServerTime();
      const watermarked = await renderWatermarkedAttendancePhoto(
        img,
        buildWatermarkInfo(serverNow, 'gallery')
      );
      stopCameraStream();
      setCaptured(prev => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return {
          file: watermarked.file,
          previewUrl: watermarked.previewUrl,
          source: 'gallery',
          serverDate: serverNow.date,
          serverTime: serverNow.time,
        };
      });
    } catch (error: any) {
      setSubmitError(error?.message || 'Gagal memproses foto dari galeri.');
    } finally {
      URL.revokeObjectURL(objectUrl);
      setIsProcessingImage(false);
    }
  };

  const handleRetake = () => {
    setCaptured(prev => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
    setSubmitError(null);
    void startCamera(facingMode);
  };

  const handleSubmit = async () => {
    if (!captured) return;
    if (gps.status !== 'ready' || gps.lat == null || gps.lng == null) {
      setSubmitError('Lokasi GPS belum tersedia. Klik Muat Ulang GPS terlebih dahulu.');
      return;
    }
    if (isOutOfWfoRadius) {
      setSubmitError(
        `Lokasi Anda sekitar ${Math.round(gps.distanceMeters || 0)} m dari ${officeLocation.name}. Presensi WFO hanya dalam radius ${officeLocation.radiusMeters} m.`
      );
      return;
    }

    setSubmitError(null);
    setIsSubmitting(true);
    try {
      const uploadResult = await api.uploadImageToCloudinary({
        file: captured.file,
        folder: 'hadirku/attendance',
      });
      if (!uploadResult.success || !uploadResult.url) {
        throw new Error(uploadResult.message || 'Gagal mengunggah foto presensi.');
      }
      await onConfirm({
        photoUrl: uploadResult.url,
        coordinates: { lat: gps.lat, lng: gps.lng },
        locationLabel: gps.locationLabel,
        serverDate: captured.serverDate,
        serverTime: captured.serverTime,
      });
      onClose();
    } catch (error: any) {
      setSubmitError(error?.message || 'Gagal menyimpan presensi dengan foto.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-5 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-xl rounded-2xl border border-[#E4EAF0] bg-white shadow-2xl overflow-hidden flex flex-col max-h-[94vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E4EAF0] px-4 py-3.5 sm:px-5 bg-[#F8FAFB]">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EAF2F8] text-[#123B59]">
              <Camera className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[10px] font-bold tracking-[.12em] text-[#4C83B5] uppercase">
                KAMERA PRESENSI OTOMATIS ({workMode})
              </p>
              <h3 className="text-sm font-bold text-[#123B59]">{title}</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="rounded-lg p-1.5 text-[#6F7F8D] hover:bg-[#E4EAF0] hover:text-[#123B59] transition cursor-pointer disabled:opacity-50"
            aria-label="Tutup kamera presensi"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Live Telemetry Bar: Server Clock + GPS */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-[#123B59]">
                  <Clock className="h-3.5 w-3.5 text-[#4C83B5]" />
                  <span>Jam Server WIB</span>
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    isServerSynced
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-amber-50 text-amber-700'
                  }`}
                >
                  {isServerSynced ? 'Tersinkron' : 'Sinkronisasi...'}
                </span>
              </div>
              <p className="mt-1 font-mono font-bold text-[#123B59] tabular-nums">
                {liveServerClock.date} · {liveServerClock.time} WIB
              </p>
            </div>

            <div
              className={`rounded-xl border px-3 py-2.5 ${
                gps.status === 'error' || isOutOfWfoRadius
                  ? 'border-[#E3C4D0] bg-[#FCF3F6]'
                  : gps.status === 'ready'
                  ? 'border-[#C8DCEB] bg-[#EEF6FB]'
                  : 'border-[#E4EAF0] bg-[#F8FAFB]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-[#123B59]">
                  <MapPin className="h-3.5 w-3.5 text-[#4C83B5]" />
                  <span>Lokasi GPS</span>
                </span>
                <button
                  type="button"
                  onClick={detectLocation}
                  disabled={gps.status === 'loading' || isSubmitting}
                  className="inline-flex items-center gap-1 text-[10px] font-bold text-[#28618F] hover:underline cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${gps.status === 'loading' ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
              {gps.status === 'loading' ? (
                <p className="mt-1 text-[11px] text-[#6F7F8D]">Mendeteksi koordinat GPS...</p>
              ) : gps.status === 'error' ? (
                <p className="mt-1 text-[11px] font-semibold text-[#B84469]">{gps.error}</p>
              ) : gps.status === 'ready' ? (
                <div className="mt-1 space-y-0.5">
                  <p className="text-[11px] font-semibold text-[#123B59] line-clamp-1" title={gps.locationLabel}>
                    {gps.locationLabel}
                  </p>
                  <p className="font-mono text-[10px] text-[#4C83B5]">
                    {gps.lat?.toFixed(6)}, {gps.lng?.toFixed(6)}
                    {typeof gps.distanceMeters === 'number'
                      ? ` · ${Math.round(gps.distanceMeters)} m dari kantor`
                      : ''}
                  </p>
                </div>
              ) : (
                <p className="mt-1 text-[11px] text-[#6F7F8D]">Menyiapkan GPS...</p>
              )}
            </div>
          </div>

          {isOutOfWfoRadius && (
            <div className="rounded-xl border border-[#E3C4D0] bg-[#FCF3F6] px-3.5 py-2.5 text-xs text-[#B84469] flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Jarak Anda sekitar <strong>{Math.round(gps.distanceMeters || 0)} m</strong> dari{' '}
                <strong>{officeLocation.name}</strong> (batas WFO:{' '}
                <strong>{officeLocation.radiusMeters} m</strong>). Pindah ke area kantor atau ubah mode ke WFA/WFH jika diperbolehkan.
              </span>
            </div>
          )}

          {/* Camera Viewport or Captured Watermarked Preview */}
          <div className="relative overflow-hidden rounded-2xl border border-[#E4EAF0] bg-slate-900 aspect-[4/3] flex items-center justify-center">
            {captured ? (
              <img
                src={captured.previewUrl}
                alt="Hasil foto presensi dengan watermark"
                className="h-full w-full object-contain bg-slate-950"
              />
            ) : (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`h-full w-full object-cover ${
                    facingMode === 'user' ? 'scale-x-[-1]' : ''
                  } ${cameraStatus === 'active' ? 'opacity-100' : 'opacity-0'}`}
                />

                {cameraStatus === 'starting' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white bg-slate-900/90 p-4 text-center">
                    <Loader2 className="h-7 w-7 animate-spin text-[#A9C7DE]" />
                    <p className="text-xs font-semibold">Membuka kamera dalam aplikasi...</p>
                  </div>
                )}

                {cameraStatus === 'error' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-white bg-slate-900/95 p-5 text-center">
                    <Camera className="h-9 w-9 text-[#A9C7DE] opacity-80" />
                    <p className="text-xs leading-relaxed text-slate-200 max-w-sm">
                      {cameraError}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => void startCamera(facingMode)}
                        className="rounded-xl bg-white/15 hover:bg-white/25 px-3 py-2 text-xs font-bold text-white transition cursor-pointer"
                      >
                        Coba Buka Kamera Lagi
                      </button>
                      <button
                        type="button"
                        onClick={() => galleryInputRef.current?.click()}
                        className="rounded-xl bg-[#4C83B5] hover:bg-[#3A6D9C] px-3.5 py-2 text-xs font-bold text-white transition cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <ImageIcon className="h-3.5 w-3.5" />
                        <span>Pilih dari Galeri</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Switch camera button */}
                {cameraStatus === 'active' && (
                  <button
                    type="button"
                    onClick={handleToggleFacingMode}
                    title="Ganti kamera depan/belakang"
                    className="absolute top-3 right-3 rounded-xl bg-slate-950/60 hover:bg-slate-950/80 text-white px-2.5 py-1.5 text-[11px] font-semibold backdrop-blur-xs transition cursor-pointer inline-flex items-center gap-1.5 border border-white/15"
                  >
                    <SwitchCamera className="h-3.5 w-3.5" />
                    <span>{facingMode === 'user' ? 'Depan' : 'Belakang'}</span>
                  </button>
                )}

                {/* Live Watermark HUD Preview */}
                {cameraStatus === 'active' && (
                  <div className="pointer-events-none absolute inset-x-3 bottom-3 rounded-xl bg-[#0D2F47]/80 border border-[#A9C7DE]/35 px-3 py-2 text-white backdrop-blur-xs">
                    <p className="text-[9px] font-bold tracking-wider text-[#A9C7DE]">
                      WATERMARK OTOMATIS · {workMode} · {isServerSynced ? 'SERVER WIB' : 'WIB'}
                    </p>
                    <p className="font-mono text-xs font-bold tabular-nums">
                      {liveServerClock.date} · {liveServerClock.time} WIB
                    </p>
                    <p className="text-[10px] text-[#E8F2FA] truncate">
                      {gps.locationLabel}
                    </p>
                    {gps.status === 'ready' && gps.lat != null && gps.lng != null && (
                      <p className="font-mono text-[10px] text-[#CFE4F5]">
                        GPS: {gps.lat.toFixed(6)}, {gps.lng.toFixed(6)}
                      </p>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {submitError && (
            <div
              role="alert"
              className="rounded-xl border border-[#E3C4D0] bg-[#FCF3F6] px-3.5 py-2.5 text-xs font-semibold text-[#B84469]"
            >
              {submitError}
            </div>
          )}

          {/* Hidden Gallery File Input (no capture attribute -> opens Gallery/Files) */}
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleGallerySelect}
          />
        </div>

        {/* Footer Actions */}
        <div className="border-t border-[#E4EAF0] bg-[#F8FAFB] px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
          {!captured ? (
            <>
              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                disabled={isProcessingImage || gps.status === 'loading'}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#C8DCEB] bg-white hover:bg-[#EAF2F8] px-4 py-2.5 text-xs font-bold text-[#123B59] transition cursor-pointer disabled:opacity-50"
              >
                <ImageIcon className="h-4 w-4 text-[#4C83B5]" />
                <span>Upload dari Galeri</span>
              </button>

              <button
                type="button"
                onClick={handleCaptureFromCamera}
                disabled={
                  cameraStatus !== 'active' ||
                  isProcessingImage ||
                  gps.status !== 'ready' ||
                  isOutOfWfoRadius
                }
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#123B59] hover:bg-[#0D2F47] px-5 py-2.5 text-xs font-bold text-white transition cursor-pointer shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isProcessingImage ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Camera className="h-4 w-4" />
                )}
                <span>
                  {isProcessingImage
                    ? 'Menambahkan Watermark...'
                    : gps.status !== 'ready'
                    ? 'Menunggu GPS...'
                    : 'Ambil Foto & Watermark'}
                </span>
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleRetake}
                  disabled={isSubmitting}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E4EAF0] bg-white hover:bg-[#F4F6F8] px-4 py-2.5 text-xs font-bold text-[#123B59] transition cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Foto Ulang</span>
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  disabled={isSubmitting}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#C8DCEB] bg-white hover:bg-[#EAF2F8] px-3.5 py-2.5 text-xs font-bold text-[#28618F] transition cursor-pointer disabled:opacity-50"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  <span>Ganti dari Galeri</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleSubmit}
                disabled={isSubmitting || gps.status !== 'ready' || isOutOfWfoRadius}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#123B59] hover:bg-[#0D2F47] px-5 py-2.5 text-xs font-bold text-white transition cursor-pointer shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSubmitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-[#A9C7DE]" />
                )}
                <span>{isSubmitting ? 'Mengunggah & Menyimpan...' : 'Kirim Foto & Check-In'}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
