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
