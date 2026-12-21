import React, { useRef, useState } from 'react';
import logoUrl from '../../assets/2D PSA LOGO.png';
import { CertificateTemplate } from '../../utils/certificateTemplate';
import {
  CERTIFICATE_PAGE_HEIGHT_MM,
  CERTIFICATE_PAGE_WIDTH_MM,
  PSA_LOGO_ELEMENT_URL,
  mmToCqw,
  resolveCertificateSigner,
  resolveCertificateText,
  type CertificateCustomElement,
  type CertificateElementKey,
  type CertificateSettings,
  type CertificateSignerOverride,
  type CertificateTextContext,
  type CertificateTextKey,
} from '../../utils/certificateLayout';

interface CertificateTemplatePreviewProps {
  template: CertificateTemplate;
  title: string;
  recipientName: string;
  nim: string;
  description: string;
  issuedDate: string;
  certificateNumber: string;
  issuerName: string;
  issuerRole?: string;
  /** TTD & identitas penandatangan aktual; fallback ke TTD global bila kosong. */
  signatureUrl?: string;
  signerName?: string;
  signerRole?: string;
  signedBy?: string;
  signedByName?: string;
  signedByRole?: string;
  signedAt?: string;
  /** Konfigurasi admin (kop, logo, TTD, dan koordinat). */
  settings?: CertificateSettings;
  /** Aktifkan drag untuk mengatur koordinat elemen. */
  editable?: boolean;
  selectedKey?: string | null;
  onSelectElement?: (key: string | null) => void;
  onMoveElement?: (key: string, x: number, y: number) => void;
  onResizeElement?: (key: string, width: number, size: number) => void;
  /** Aktifkan snap ke grid/tengah halaman dan elemen lain. */
  snapEnabled?: boolean;
  /** Tampilkan grid panduan di kanvas saat mengedit. */
  showGrid?: boolean;
  /** Jarak grid dalam milimeter. */
  gridSize?: number;
}

const formatPreviewDate = (value: string) => {
  const date = new Date(`${value}T00:00:00+07:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  });
};

/** 1 pt ≈ 0,3528 mm; 1 cqw = 2,97 mm. */
const ptToCqw = (pt: number) => mmToCqw(pt * 0.3528);
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const SNAP_TOLERANCE_MM = 2.5;

interface SnapResult {
  value: number;
  guide?: number;
}

export const CertificateTemplatePreview: React.FC<CertificateTemplatePreviewProps> = ({
  template,
  title,
  recipientName,
  nim,
  description,
  issuedDate,
  certificateNumber,
  issuerName,
  issuerRole,
  signatureUrl,
  signerName: signerNameProp,
  signerRole: signerRoleProp,
  signedBy,
  signedByName,
  signedByRole,
  signedAt,
  settings,
  editable = false,
  selectedKey = null,
  onSelectElement,
  onMoveElement,
  onResizeElement,
  snapEnabled = true,
  showGrid = true,
  gridSize = 10,
}) => {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [activeGuides, setActiveGuides] = useState<{ x?: number; y?: number }>({});
  const fontFamily = template.font === 'times'
    ? 'Georgia, "Times New Roman", serif'
    : '"Helvetica Neue", Arial, sans-serif';
  const isModern = template.frame === 'modern';
  const isMinimal = template.frame === 'minimal';
  const inset = isModern ? '5%' : '4%';
  const layout = settings?.layout;
  const orgName = settings?.orgName || 'PUNYA SKILL ACADEMY';
  const contact = [settings?.address, settings?.email, settings?.phone].filter(Boolean).join(' | ');
  const note = settings?.note || 'Dokumen ini diterbitkan secara digital melalui sistem absensi Punya Skill Academy.';
  const signerOverride: CertificateSignerOverride = {
    signatureUrl, signerName: signerNameProp, signerRole: signerRoleProp,
    signedBy, signedByName, signedByRole, signedAt,
  };
  const resolvedSigner = settings
    ? resolveCertificateSigner(settings, signerOverride, issuerName, issuerRole)
    : null;
  const signerName = resolvedSigner?.signerName || signerNameProp || signedByName || issuerName || 'Nama penerbit';
  const signerRole = resolvedSigner?.signerRole || signerRoleProp || signedByRole || issuerRole || 'Mentor';
  const signerSignatureUrl = resolvedSigner?.signatureUrl || signatureUrl || settings?.signatureUrl || '';
  const textContext: CertificateTextContext = {
    certificateNumber: certificateNumber || '',
    title: title || '',
    recipientName: recipientName || '',
    nim: nim || '',
    description: description || '',
    date: issuedDate ? formatPreviewDate(issuedDate) : '',
    issuerName: issuerName || signerName || '',
    issuerRole: issuerRole || signerRole || '',
    signerName,
    signerRole,
    signedAt: signedAt ? formatPreviewDate(String(signedAt).slice(0, 10)) : (issuedDate ? formatPreviewDate(issuedDate) : ''),
  };
  const textAt = (key: CertificateTextKey, fallback = '') => {
    const value = resolveCertificateText(settings, key, textContext, fallback);
    return value || fallback;
  };

  const alignmentTargets = (axis: 'x' | 'y', ignoreKey: string): number[] => {
    const targets = axis === 'x'
      ? [0, CERTIFICATE_PAGE_WIDTH_MM / 4, CERTIFICATE_PAGE_WIDTH_MM / 2, (CERTIFICATE_PAGE_WIDTH_MM * 3) / 4, CERTIFICATE_PAGE_WIDTH_MM]
      : [0, CERTIFICATE_PAGE_HEIGHT_MM / 4, CERTIFICATE_PAGE_HEIGHT_MM / 2, (CERTIFICATE_PAGE_HEIGHT_MM * 3) / 4, CERTIFICATE_PAGE_HEIGHT_MM];
    (Object.keys(layout || {}) as CertificateElementKey[]).forEach(key => {
      if (key === ignoreKey) return;
      const item = layout?.[key];
      if (!item?.visible) return;
      if (axis === 'x') targets.push(item.x, item.x + item.width / 2, item.x + item.width);
      else targets.push(item.y);
    });
    (settings?.customElements || []).forEach(item => {
      if (item.id === ignoreKey || !item.visible) return;
      if (axis === 'x') targets.push(item.x, item.x + item.width / 2, item.x + item.width);
      else targets.push(item.y, item.y + Math.min(item.size, 30) / 2);
    });
    return Array.from(new Set(targets.map(value => Math.round(value * 10) / 10)));
  };

  const snapPosition = (
    value: number,
    axis: 'x' | 'y',
    elementSize: number,
    ignoreKey: string,
    min: number,
    max: number
  ): SnapResult => {
    if (!snapEnabled) return { value: clamp(Math.round(value * 10) / 10, min, max) };
    let best: SnapResult = { value: clamp(Math.round(value / gridSize) * gridSize, min, max) };
    let bestDistance = Math.abs(value - best.value);
    alignmentTargets(axis, ignoreKey).forEach(target => {
      const candidate = target - elementSize / 2;
      const distance = Math.abs(value - candidate);
      if (distance <= SNAP_TOLERANCE_MM && distance < bestDistance) {
        best = { value: clamp(Math.round(candidate * 10) / 10, min, max), guide: target };
        bestDistance = distance;
      }
    });
    return best;
  };

  const boxStyle = (key: string, text = true): React.CSSProperties => {
    const item = layout?.[key as CertificateElementKey];
    if (!item) return { display: 'none' };
    const baselineOffset = text ? item.size * 0.3528 * 0.8 : 0;
    return {
      position: 'absolute',
      left: `${mmToCqw(item.x)}cqw`,
      top: `${mmToCqw(Math.max(0, item.y - baselineOffset))}cqw`,
      width: `${mmToCqw(item.width)}cqw`,
      display: item.visible ? 'flex' : 'none',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'flex-start',
      textAlign: 'center',
      cursor: editable ? 'grab' : undefined,
      outline: editable && selectedKey === key ? `${mmToCqw(0.5)}cqw dashed #2563EB` : undefined,
      outlineOffset: `${mmToCqw(0.8)}cqw`,
      zIndex: editable && selectedKey === key ? 3 : 1,
      touchAction: editable ? 'none' : undefined,
    };
  };

  const startDrag = (event: React.PointerEvent, key: string) => {
    if (!editable || !layout || !onMoveElement) return;
    const start = layout[key as CertificateElementKey];
    if (!start) return;
    event.preventDefault();
    event.stopPropagation();
    onSelectElement?.(key);
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const originX = event.clientX;
    const originY = event.clientY;
    const handleMove = (moveEvent: PointerEvent) => {
      const dx = ((moveEvent.clientX - originX) / rect.width) * CERTIFICATE_PAGE_WIDTH_MM;
      const dy = ((moveEvent.clientY - originY) / rect.height) * CERTIFICATE_PAGE_HEIGHT_MM;
      const snappedX = snapPosition(start.x + dx, 'x', start.width, key, 0, CERTIFICATE_PAGE_WIDTH_MM - start.width);
      const snappedY = snapPosition(start.y + dy, 'y', 0, key, 0, CERTIFICATE_PAGE_HEIGHT_MM);
      setActiveGuides({ x: snappedX.guide, y: snappedY.guide });
      onMoveElement(key, snappedX.value, snappedY.value);
    };
    const handleUp = () => {
      setActiveGuides({});
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const startBuiltInResize = (event: React.PointerEvent, key: string) => {
    if (!editable || !layout || !onResizeElement) return;
    const start = layout[key as CertificateElementKey];
    if (!start) return;
    event.preventDefault();
    event.stopPropagation();
    onSelectElement?.(key);
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const originX = event.clientX;
    const originY = event.clientY;
    const handleMove = (moveEvent: PointerEvent) => {
      const dx = ((moveEvent.clientX - originX) / rect.width) * CERTIFICATE_PAGE_WIDTH_MM;
      const dy = ((moveEvent.clientY - originY) / rect.height) * CERTIFICATE_PAGE_HEIGHT_MM;
      onResizeElement(
        key,
        clamp(Math.round((start.width + dx) * 10) / 10, 10, CERTIFICATE_PAGE_WIDTH_MM),
        clamp(Math.round((start.size + dy * 0.6) * 10) / 10, 4, 120)
      );
    };
    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const element = (
    key: string,
    content: React.ReactNode,
    text = true
  ) => (
    <div
      style={boxStyle(key, text)}
      onPointerDown={event => startDrag(event, key)}
      title={editable ? `Geser: ${key}` : undefined}
    >
      {content}
      {editable && selectedKey === key && (
        <span
          onPointerDown={event => startBuiltInResize(event, key)}
          style={{
            position: 'absolute',
            right: `${mmToCqw(-2)}cqw`,
            bottom: `${mmToCqw(-2)}cqw`,
            width: `${mmToCqw(4)}cqw`,
            height: `${mmToCqw(4)}cqw`,
            background: '#2563EB',
            border: '0.2cqw solid white',
            cursor: 'nwse-resize',
            zIndex: 5,
          }}
        />
      )}
    </div>
  );

  const startCustomDrag = (event: React.PointerEvent, id: string, itemX: number, itemY: number, itemWidth: number) => {
    if (!editable || !onMoveElement) return;
    event.preventDefault();
    event.stopPropagation();
    onSelectElement?.(id);
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const originX = event.clientX;
    const originY = event.clientY;
    const handleMove = (moveEvent: PointerEvent) => {
      const dx = ((moveEvent.clientX - originX) / rect.width) * CERTIFICATE_PAGE_WIDTH_MM;
      const dy = ((moveEvent.clientY - originY) / rect.height) * CERTIFICATE_PAGE_HEIGHT_MM;
      const snappedX = snapPosition(itemX + dx, 'x', itemWidth, id, 0, CERTIFICATE_PAGE_WIDTH_MM - itemWidth);
      const snappedY = snapPosition(itemY + dy, 'y', 0, id, 0, CERTIFICATE_PAGE_HEIGHT_MM);
      setActiveGuides({ x: snappedX.guide, y: snappedY.guide });
      onMoveElement(id, snappedX.value, snappedY.value);
    };
    const handleUp = () => {
      setActiveGuides({});
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const startCustomResize = (event: React.PointerEvent, id: string, itemWidth: number, itemSize: number) => {
    if (!editable || !onResizeElement) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const originX = event.clientX;
    const originY = event.clientY;
    const handleMove = (moveEvent: PointerEvent) => {
      const dx = ((moveEvent.clientX - originX) / rect.width) * CERTIFICATE_PAGE_WIDTH_MM;
      const dy = ((moveEvent.clientY - originY) / rect.height) * CERTIFICATE_PAGE_HEIGHT_MM;
      onResizeElement(
        id,
        clamp(Math.round((itemWidth + dx) * 10) / 10, 10, CERTIFICATE_PAGE_WIDTH_MM),
        clamp(Math.round((itemSize + dy * 0.6) * 10) / 10, 2, 80)
      );
    };
    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const renderCustomElement = (item: CertificateCustomElement) => {
    if (!item.visible) return null;
    const selected = editable && selectedKey === item.id;
    const commonStyle: React.CSSProperties = {
      position: 'absolute',
      left: `${mmToCqw(item.x)}cqw`,
      top: `${mmToCqw(item.y)}cqw`,
      width: `${mmToCqw(item.width)}cqw`,
      zIndex: selected ? 20 : Math.max(1, Math.min(10, item.z)),
      cursor: editable ? 'grab' : 'default',
      touchAction: editable ? 'none' : undefined,
      outline: selected ? `${mmToCqw(0.5)}cqw dashed #2563EB` : undefined,
      outlineOffset: `${mmToCqw(0.8)}cqw`,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
    };
    return (
      <div
        key={item.id}
        style={commonStyle}
        onPointerDown={event => startCustomDrag(event, item.id, item.x, item.y, item.width)}
        title={editable ? `Geser elemen: ${item.type}` : undefined}
      >
        {item.type === 'text' && (
          <div style={{ fontSize: `${ptToCqw(item.size)}cqw`, color: item.color || template.text, textAlign: 'center', width: '100%', whiteSpace: 'pre-wrap' }}>
            {item.text || 'Teks baru'}
          </div>
        )}
        {item.type === 'line' && (
          <span style={{ display: 'block', width: '100%', borderTop: `${mmToCqw(Math.max(0.2, item.size / 10))}cqw solid ${item.color || template.primary}` }} />
        )}
        {item.type === 'box' && (
          <span style={{ display: 'block', width: '100%', height: `${mmToCqw(item.size)}cqw`, background: item.background || '#E4EAF0', border: `${mmToCqw(0.2)}cqw solid ${item.color || '#C8DCEB'}` }} />
        )}
        {item.type === 'image' && item.url && (
          <img src={item.url === PSA_LOGO_ELEMENT_URL ? logoUrl : item.url} alt={item.text || 'Gambar'} style={{ width: '100%', height: `${mmToCqw(item.size)}cqw`, objectFit: 'contain' }} />
        )}
        {selected && (
          <span
            onPointerDown={event => startCustomResize(event, item.id, item.width, item.size)}
            style={{
              position: 'absolute',
              right: `${mmToCqw(-2)}cqw`,
              bottom: `${mmToCqw(-2)}cqw`,
              width: `${mmToCqw(4)}cqw`,
              height: `${mmToCqw(4)}cqw`,
              background: '#2563EB',
              border: '0.2cqw solid white',
              cursor: 'nwse-resize',
            }}
          />
        )}
      </div>
    );
  };

  return (
    <div className="overflow-hidden rounded-xl border border-[#DCE4EA] shadow-sm">
      <div style={{ containerType: 'inline-size' }}>
        <div
          ref={canvasRef}
          style={{
            position: 'relative',
            width: '100%',
            paddingBottom: '70.707%',
            background: template.background,
            fontFamily,
            color: template.text,
          }}
          onPointerDown={() => editable && onSelectElement?.(null)}
        >
          {editable && showGrid && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                pointerEvents: 'none',
                zIndex: 0,
                opacity: 0.35,
                backgroundImage: `linear-gradient(to right, rgba(37,99,235,0.22) 0.1cqw, transparent 0.1cqw), linear-gradient(to bottom, rgba(37,99,235,0.22) 0.1cqw, transparent 0.1cqw)`,
                backgroundSize: `${mmToCqw(gridSize)}cqw ${mmToCqw(gridSize)}cqw`,
              }}
            />
          )}
          {editable && snapEnabled && activeGuides.x !== undefined && (
            <div
              style={{ position: 'absolute', left: `${mmToCqw(activeGuides.x)}cqw`, top: 0, bottom: 0, width: '0.12cqw', background: '#2563EB', zIndex: 30, pointerEvents: 'none' }}
            />
          )}
          {editable && snapEnabled && activeGuides.y !== undefined && (
            <div
              style={{ position: 'absolute', top: `${mmToCqw(activeGuides.y)}cqw`, left: 0, right: 0, height: '0.12cqw', background: '#2563EB', zIndex: 30, pointerEvents: 'none' }}
            />
          )}
          {isModern && (
            <>
              <div style={{ position: 'absolute', inset: 0, width: '3.1%', background: template.primary }} />
              <div style={{ position: 'absolute', left: '3.5%', top: 0, bottom: 0, width: '0.55%', background: template.accent }} />
            </>
          )}
          <div
            style={{
              position: 'absolute',
              inset,
              border: `${isMinimal ? '0.18cqw' : '0.34cqw'} solid ${template.primary}`,
              borderRadius: isMinimal ? '0.3cqw' : '0.6cqw',
              pointerEvents: 'none',
            }}
          >
            {!isMinimal && (
              <div
                style={{
                  position: 'absolute',
                  inset: '1.4%',
                  border: `0.12cqw solid ${template.accent}`,
                  borderRadius: '0.3cqw',
                }}
              />
            )}
          </div>

          {element('logoMain', (
            <img
              src={settings?.logoMainUrl || logoUrl}
              alt="Logo utama"
              style={{
                height: `${mmToCqw(layout?.logoMain.size || 18)}cqw`,
                maxWidth: '100%',
                objectFit: 'contain',
              }}
            />
          ), false)}

          {element('partnerLogos', (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.8cqw', width: '100%' }}>
              {(settings?.partnerLogos || []).map((partner, index) => (
                <img
                  key={`${partner.url}-${index}`}
                  src={partner.url}
                  alt={partner.name || `Logo mitra ${index + 1}`}
                  title={partner.name || undefined}
                  style={{
                    height: `${mmToCqw(layout?.partnerLogos.size || 14)}cqw`,
                    maxWidth: '100%',
                    objectFit: 'contain',
                  }}
                />
              ))}
            </div>
          ), false)}

          {element('orgName', (
            <div style={{ fontSize: `${ptToCqw(layout?.orgName.size || 10)}cqw`, fontWeight: 700, letterSpacing: '0.18em', color: template.primary }}>
              {orgName}
            </div>
          ))}

          {element('contact', (
            <div style={{ fontSize: `${ptToCqw(layout?.contact.size || 7.5)}cqw`, color: template.muted }}>
              {contact}
            </div>
          ))}

          {element('heading', (
            <div style={{ fontSize: `${ptToCqw(layout?.heading.size || 34)}cqw`, fontWeight: 700, letterSpacing: '0.12em', lineHeight: 1, color: template.primary }}>
              {textAt('heading', 'SERTIFIKAT')}
            </div>
          ))}

          {element('number', (
            <div style={{ fontSize: `${ptToCqw(layout?.number.size || 9.5)}cqw`, fontWeight: 700, letterSpacing: '0.05em', color: template.text }}>
              {textAt('number', certificateNumber || 'PSA/MAG/001/12/2026')}
            </div>
          ))}

          {element('title', (
            <div style={{ fontSize: `${ptToCqw(layout?.title.size || 11)}cqw`, color: template.muted, textTransform: 'uppercase', lineHeight: 1.35 }}>
              {textAt('title', title || 'Sertifikat Kelulusan Magang')}
            </div>
          ))}

          {element('recipientLabel', (
            <div style={{ fontSize: `${ptToCqw(layout?.recipientLabel.size || 10)}cqw`, color: template.muted }}>
              {textAt('recipientLabel', 'Diberikan dengan bangga kepada')}
            </div>
          ))}

          {element('recipientName', (
            <div style={{ fontSize: `${ptToCqw(layout?.recipientName.size || 32)}cqw`, fontWeight: 700, lineHeight: 1.1, color: template.text }}>
              {textAt('recipientName', recipientName || 'Nama Peserta')}
              <span style={{ display: 'block', width: '62%', borderTop: `${mmToCqw(0.7)}cqw solid ${template.accent}`, marginTop: `${mmToCqw(2)}cqw` }} />
            </div>
          ))}

          {element('nim', (
            <div style={{ fontSize: `${ptToCqw(layout?.nim.size || 10)}cqw`, color: template.muted }}>
              {textAt('nim', nim ? `NIM ${nim}` : 'NIM peserta')}
            </div>
          ))}

          {element('description', (
            <div style={{ fontSize: `${ptToCqw(layout?.description.size || 10)}cqw`, lineHeight: 1.5, color: template.muted }}>
              {textAt('description', description || 'Deskripsi atau catatan portofolio peserta akan tampil di sini.')}
            </div>
          ))}

          {element('date', (
            <div style={{ fontSize: `${ptToCqw(layout?.date.size || 10.5)}cqw`, fontWeight: 700, color: template.text }}>
              {textAt('date', formatPreviewDate(issuedDate) || '-')}
              <div style={{ fontSize: `${ptToCqw(8)}cqw`, fontWeight: 400, color: template.muted }}>{textAt('dateLabel', 'Tanggal terbit')}</div>
            </div>
          ))}

          {element('signatureImage', (
            signerSignatureUrl ? (
              <img
                src={signerSignatureUrl}
                alt="Tanda tangan digital"
                style={{
                  height: `${mmToCqw(layout?.signatureImage.size || 17)}cqw`,
                  maxWidth: '100%',
                  objectFit: 'contain',
                }}
              />
            ) : (
              <div
                style={{
                  width: '100%',
                  height: `${mmToCqw(layout?.signatureImage.size || 17)}cqw`,
                  border: editable ? `${mmToCqw(0.2)}cqw dashed #C8D5DF` : 'none',
                  borderRadius: '0.3cqw',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#8A97A3',
                  fontSize: `${ptToCqw(7)}cqw`,
                }}
              >
                {editable ? 'Area tanda tangan' : ''}
              </div>
            )
          ), false)}

          {element('signature', (
            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <span style={{ display: 'block', width: '100%', borderTop: `${mmToCqw(0.5)}cqw solid ${template.primary}`, marginBottom: `${mmToCqw(1.2)}cqw` }} />
              <div style={{ fontSize: `${ptToCqw(layout?.signature.size || 11)}cqw`, fontWeight: 700, color: template.text }}>
                {signerName}
              </div>
              <div style={{ fontSize: `${ptToCqw(8)}cqw`, color: template.muted }}>{signerRole}</div>
            </div>
          ), false)}

          {(settings?.customElements || []).map(renderCustomElement)}

          <div
            style={{
              position: 'absolute',
              left: `${mmToCqw(19)}cqw`,
              top: `${mmToCqw(145)}cqw`,
              width: `${mmToCqw(22)}cqw`,
              height: `${mmToCqw(22)}cqw`,
              border: `${mmToCqw(0.2)}cqw dashed ${template.muted}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: `${ptToCqw(7)}cqw`,
              color: template.muted,
              pointerEvents: 'none',
            }}
          >
            QR
          </div>

          {element('footer', (
            <div style={{ fontSize: `${ptToCqw(layout?.footer.size || 7.5)}cqw`, color: template.muted, lineHeight: 1.4 }}>
              {note}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
