import { randomUUID } from 'crypto';
import { Router, type Response } from 'express';
import { authenticateToken, authorizeRoles, type AuthenticatedRequest } from './auth.js';
import { getPool } from './db.js';
import {
  DEFAULT_CERTIFICATE_SETTINGS,
  normalizeCertificateSettings,
  type CertificateSettings,
} from '../src/utils/certificateLayout.js';

const SETTINGS_ID = 'global';

/** Dipakai juga oleh generator PDF server supaya hasil cetak sama dengan pratinjau. */
export async function getCertificateSettings(): Promise<CertificateSettings> {
  try {
    const [rows] = await getPool().query<any[]>(
      'SELECT * FROM certificate_settings WHERE id = ? LIMIT 1',
      [SETTINGS_ID]
    );
    if (!rows.length) return DEFAULT_CERTIFICATE_SETTINGS;
    const row = rows[0];
    return normalizeCertificateSettings({
      orgName: row.org_name,
      address: row.address,
      email: row.email,
      phone: row.phone,
      note: row.note,
      logoMainUrl: row.logo_main_url,
      partnerLogos: row.partner_logos,
      signatureUrl: row.signature_url,
      signerName: row.signer_name,
      signerRole: row.signer_role,
      texts: row.texts,
      layout: row.layout,
      customElements: row.custom_elements,
    });
  } catch (error) {
    console.warn('[Certificate Settings] Gagal memuat, pakai bawaan:', error);
    return DEFAULT_CERTIFICATE_SETTINGS;
  }
}

const parsePresetSettings = (value: unknown): CertificateSettings => {
  if (typeof value === 'string') {
    try {
      return normalizeCertificateSettings(JSON.parse(value));
    } catch {
      return DEFAULT_CERTIFICATE_SETTINGS;
    }
  }
  return normalizeCertificateSettings(value);
};

const mapPresetRow = (row: any) => ({
  id: String(row.id),
  name: String(row.name || ''),
  settings: parsePresetSettings(row.settings),
  createdBy: row.created_by ? String(row.created_by) : '',
  createdAt: row.created_at ? new Date(row.created_at).toISOString() : '',
  updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : '',
});

export const certificateSettingsRouter = Router();
certificateSettingsRouter.use(authenticateToken);

certificateSettingsRouter.get('/', async (_req: AuthenticatedRequest, res: Response) => {
  return res.json({ success: true, settings: await getCertificateSettings() });
});

certificateSettingsRouter.put('/', authorizeRoles('admin'), async (req: AuthenticatedRequest, res: Response) => {
  const settings = normalizeCertificateSettings(req.body?.settings ?? req.body);
  try {
    await getPool().query(
      `INSERT INTO certificate_settings
        (id, org_name, address, email, phone, note, logo_main_url, partner_logos,
         signature_url, signer_name, signer_role, texts, layout, custom_elements, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE
         org_name = VALUES(org_name), address = VALUES(address), email = VALUES(email),
         phone = VALUES(phone), note = VALUES(note), logo_main_url = VALUES(logo_main_url),
         partner_logos = VALUES(partner_logos), signature_url = VALUES(signature_url),
         signer_name = VALUES(signer_name), signer_role = VALUES(signer_role),
         texts = VALUES(texts), layout = VALUES(layout), custom_elements = VALUES(custom_elements),
         updated_by = VALUES(updated_by), updated_at = NOW()`,
      [
        SETTINGS_ID,
        settings.orgName,
        settings.address,
        settings.email,
        settings.phone,
        settings.note,
        settings.logoMainUrl,
        JSON.stringify(settings.partnerLogos),
        settings.signatureUrl,
        settings.signerName,
        settings.signerRole,
        JSON.stringify(settings.texts),
        JSON.stringify(settings.layout),
        JSON.stringify(settings.customElements),
        req.user?.id || null,
      ]
    );
    return res.json({ success: true, message: 'Konfigurasi sertifikat disimpan.', settings });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal menyimpan konfigurasi sertifikat.', error: error.message });
  }
});

certificateSettingsRouter.get('/presets', authorizeRoles('admin'), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const [rows] = await getPool().query<any[]>(
      'SELECT id, name, settings, created_by, created_at, updated_at FROM certificate_template_presets ORDER BY updated_at DESC, created_at DESC'
    );
    return res.json({ success: true, presets: rows.map(mapPresetRow) });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal memuat template sertifikat.', error: error.message });
  }
});

certificateSettingsRouter.post('/presets', authorizeRoles('admin'), async (req: AuthenticatedRequest, res: Response) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ success: false, message: 'Nama template wajib diisi.' });
  if (name.length > 120) return res.status(400).json({ success: false, message: 'Nama template maksimal 120 karakter.' });

  const settings = normalizeCertificateSettings(req.body?.settings ?? {});
  const id = randomUUID();
  try {
    await getPool().query(
      `INSERT INTO certificate_template_presets (id, name, settings, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, NOW(), NOW())`,
      [id, name, JSON.stringify(settings), req.user?.id || null]
    );
    const [rows] = await getPool().query<any[]>(
      'SELECT id, name, settings, created_by, created_at, updated_at FROM certificate_template_presets WHERE id = ? LIMIT 1',
      [id]
    );
    return res.status(201).json({ success: true, message: 'Template sertifikat disimpan.', preset: rows[0] ? mapPresetRow(rows[0]) : { id, name, settings } });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal menyimpan template sertifikat.', error: error.message });
  }
});

certificateSettingsRouter.put('/presets/:id', authorizeRoles('admin'), async (req: AuthenticatedRequest, res: Response) => {
  const id = String(req.params.id || '').trim();
  const name = String(req.body?.name || '').trim();
  if (!id) return res.status(400).json({ success: false, message: 'ID template tidak valid.' });
  if (!name) return res.status(400).json({ success: false, message: 'Nama template wajib diisi.' });
  if (name.length > 120) return res.status(400).json({ success: false, message: 'Nama template maksimal 120 karakter.' });

  const settings = normalizeCertificateSettings(req.body?.settings ?? {});
  try {
    const [existing] = await getPool().query<any[]>('SELECT id FROM certificate_template_presets WHERE id = ? LIMIT 1', [id]);
    if (!existing.length) return res.status(404).json({ success: false, message: 'Template sertifikat tidak ditemukan.' });

    await getPool().query(
      'UPDATE certificate_template_presets SET name = ?, settings = ?, updated_at = NOW() WHERE id = ?',
      [name, JSON.stringify(settings), id]
    );
    const [rows] = await getPool().query<any[]>(
      'SELECT id, name, settings, created_by, created_at, updated_at FROM certificate_template_presets WHERE id = ? LIMIT 1',
      [id]
    );
    return res.json({ success: true, message: 'Template sertifikat diperbarui.', preset: rows[0] ? mapPresetRow(rows[0]) : null });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal memperbarui template sertifikat.', error: error.message });
  }
});

certificateSettingsRouter.delete('/presets/:id', authorizeRoles('admin'), async (req: AuthenticatedRequest, res: Response) => {
  const id = String(req.params.id || '').trim();
  if (!id) return res.status(400).json({ success: false, message: 'ID template tidak valid.' });
  try {
    const [result] = await getPool().query<any>('DELETE FROM certificate_template_presets WHERE id = ?', [id]);
    if (!result?.affectedRows) return res.status(404).json({ success: false, message: 'Template sertifikat tidak ditemukan.' });
    return res.json({ success: true, message: 'Template sertifikat dihapus.' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal menghapus template sertifikat.', error: error.message });
  }
});
