import { INDONESIAN_DAYS, INDONESIAN_MONTHS } from './dateUtils';

export interface WatermarkLocationInfo {
  lat: number;
  lng: number;
  accuracy?: number;
  locationLabel: string;
  distanceMeters?: number;
}

export interface WatermarkPayload {
  userName: string;
  userNim: string;
  userRole: 'trainee' | 'mentor' | 'admin';
  workMode: 'WFO' | 'WFH' | 'WFA';
  source: 'camera' | 'gallery';
  serverDate: string; // YYYY-MM-DD
  serverTime: string; // HH:mm:ss
  isServerSynced: boolean;
  location: WatermarkLocationInfo;
}

export function calculateDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatJakartaDateTimeFromEpoch(epochMs: number): {
  date: string;
  time: string;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(epochMs));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}:${values.second}`,
  };
}

function formatReadableJakartaDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const dayName = INDONESIAN_DAYS[utcDay] || '';
  const monthName = INDONESIAN_MONTHS[m - 1] || '';
  return `${dayName}, ${d} ${monthName} ${y}`;
}

export async function reverseGeocodeLocation(
  lat: number,
  lng: number
): Promise<string | null> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
        lat
      )}&lon=${encodeURIComponent(lng)}&zoom=17&accept-language=id`,
      {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
        },
      }
    );
    if (!response.ok) return null;
    const data = await response.json().catch(() => null);
    if (!data) return null;
    const addr = data.address || {};
    const parts = [
      addr.road || addr.pedestrian || addr.building || addr.amenity,
      addr.suburb || addr.village || addr.neighbourhood || addr.city_district,
      addr.city || addr.town || addr.county || addr.state_district,
    ]
      .filter((value): value is string => Boolean(value && String(value).trim()))
      .slice(0, 3);

    if (parts.length > 0) {
      return parts.join(', ');
    }
    if (typeof data.display_name === 'string' && data.display_name.trim()) {
      return data.display_name
        .split(',')
        .map((segment: string) => segment.trim())
        .filter(Boolean)
        .slice(0, 3)
        .join(', ');
    }
    return null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

export async function renderWatermarkedAttendancePhoto(
  source: HTMLVideoElement | HTMLImageElement,
  payload: WatermarkPayload,
  options?: { mirrorHorizontal?: boolean }
): Promise<{ file: File; previewUrl: string }> {
  const rawWidth =
    source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth || source.width;
  const rawHeight =
    source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight || source.height;

  if (!rawWidth || !rawHeight) {
    throw new Error('Dimensi gambar tidak valid untuk diproses.');
  }

  const maxSide = 1280;
  const scale = Math.min(1, maxSide / Math.max(rawWidth, rawHeight));
  const width = Math.max(480, Math.round(rawWidth * scale));
  const height = Math.max(360, Math.round(rawHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas tidak didukung oleh browser ini.');
  }

  // Draw base photo (optionally un-mirroring selfie preview if requested)
  ctx.save();
  if (options?.mirrorHorizontal) {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(source, 0, 0, width, height);
  ctx.restore();

  // Proportional sizing based on canvas width
  const padX = Math.round(width * 0.032);
  const padY = Math.round(width * 0.024);
  const boxMargin = Math.round(width * 0.025);
  const contentWidth = width - boxMargin * 2 - padX * 2;
  const baseFontSize = Math.max(13, Math.round(width * 0.021));
  const smallFontSize = Math.max(11, Math.round(width * 0.017));
  const titleFontSize = Math.max(14, Math.round(width * 0.023));
  const lineGap = Math.round(baseFontSize * 0.42);

  const roleLabel =
    payload.userRole === 'mentor'
      ? 'Mentor'
      : payload.userRole === 'admin'
      ? 'Admin'
      : 'Peserta';
  const sourceLabel = payload.source === 'camera' ? 'KAMERA IN-APP' : 'GALERI';
  const syncLabel = payload.isServerSynced ? 'JAM SERVER WIB' : 'WIB';
  const readableDate = formatReadableJakartaDate(payload.serverDate);

  const locationLine =
    typeof payload.location.distanceMeters === 'number'
      ? `Lokasi: ${payload.location.locationLabel} (~${Math.round(
          payload.location.distanceMeters
        )} m dari kantor)`
      : `Lokasi: ${payload.location.locationLabel}`;

  const gpsLine = `GPS: ${payload.location.lat.toFixed(6)}, ${payload.location.lng.toFixed(6)}${
    payload.location.accuracy ? ` (±${Math.round(payload.location.accuracy)} m)` : ''
  }`;

  const identityLine = `${payload.userName} (${payload.userNim}) · ${roleLabel}`;
  const timeLine = `${readableDate} · ${payload.serverTime} WIB`;

  ctx.font = `600 ${baseFontSize}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  const wrappedLocationLines = wrapTextLines(ctx, locationLine, contentWidth);

  const rowCount = 4 + wrappedLocationLines.length; // badge + time + location lines + gps + identity
  const boxHeight =
    padY * 2 +
    titleFontSize +
    (rowCount - 1) * baseFontSize +
    (rowCount - 1) * lineGap +
    Math.round(smallFontSize * 0.6);

  const boxX = boxMargin;
  const boxY = Math.max(boxMargin, height - boxHeight - boxMargin);
  const boxW = width - boxMargin * 2;
  const radius = Math.round(width * 0.018);

  // Subtle bottom gradient behind card for contrast
  const grad = ctx.createLinearGradient(0, Math.max(0, boxY - 40), 0, height);
  grad.addColorStop(0, 'rgba(13, 47, 71, 0)');
  grad.addColorStop(1, 'rgba(13, 47, 71, 0.55)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, Math.max(0, boxY - 40), width, height - Math.max(0, boxY - 40));

  // Rounded dark translucent watermark card
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxW, boxHeight, radius);
  ctx.fillStyle = 'rgba(13, 47, 71, 0.84)';
  ctx.fill();
  ctx.lineWidth = Math.max(1, Math.round(width * 0.002));
  ctx.strokeStyle = 'rgba(169, 199, 222, 0.45)';
  ctx.stroke();
  ctx.restore();

  // Draw watermark text rows
  let cursorY = boxY + padY + smallFontSize;
  const textX = boxX + padX;

  ctx.textBaseline = 'alphabetic';

  // Row 1: Header badge
  ctx.font = `700 ${smallFontSize}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  ctx.fillStyle = '#A9C7DE';
  ctx.fillText(
    `HADIRKU · PRESENSI ${payload.workMode} · ${sourceLabel} · ${syncLabel}`,
    textX,
    cursorY
  );

  // Row 2: Server Date & Time
  cursorY += titleFontSize + lineGap;
  ctx.font = `700 ${titleFontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(timeLine, textX, cursorY);

  // Row 3+: Location lines
  ctx.font = `600 ${baseFontSize}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  ctx.fillStyle = '#E8F2FA';
  for (const line of wrappedLocationLines) {
    cursorY += baseFontSize + lineGap;
    ctx.fillText(line, textX, cursorY);
  }

  // GPS Coordinates
  cursorY += baseFontSize + lineGap;
  ctx.font = `600 ${smallFontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  ctx.fillStyle = '#CFE4F5';
  ctx.fillText(gpsLine, textX, cursorY);

  // Identity
  cursorY += baseFontSize + lineGap;
  ctx.font = `600 ${smallFontSize}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  ctx.fillStyle = '#A9C7DE';
  ctx.fillText(identityLine, textX, cursorY);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      result => {
        if (result) resolve(result);
        else reject(new Error('Gagal memproses foto watermark.'));
      },
      'image/jpeg',
      0.86
    );
  });

  const safeDate = payload.serverDate.replace(/[^0-9-]/g, '') || 'today';
  const safeTime = payload.serverTime.replace(/[^0-9]/g, '') || String(Date.now());
  const file = new File([blob], `presensi-${safeDate}-${safeTime}.jpg`, {
    type: 'image/jpeg',
  });
  const previewUrl = URL.createObjectURL(blob);

  return { file, previewUrl };
}
