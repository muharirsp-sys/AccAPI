-- =====================================================================
-- Pemeriksaan Tax di Claim Workflow (owner 6 Nov dan 24 Des 2026):
--   claim_workflow.tax_review : menyetujui atau mengembalikan berkas klaim ber-PPN/PPh. HANYA grup Tax. Kunci KAPABILITAS (centang modul tidak
--                               memberinya); Admin dan tim Claim tetap ditolak server walau kunci ini tercentang di grupnya.
--   Grup "Tax" (dibuat bila belum ada): dashboard.view + claim_workflow.view + claim_workflow.tax_review.
--
-- Dijalankan IT Support SATU KALI sesudah image dengan kunci ini terpasang. Idempoten (ON CONFLICT DO NOTHING; jalan kedua = 0 baris).
-- Hanya MENAMBAH grup/izin; tidak ada izin yang dicabut. Sesudahnya masukkan anggota tim Tax ke grup "Tax" di /admin/groups. Anggota Tax tidak boleh
-- sekaligus berada di grup Admin, Manager, atau Claim: izinnya digabung, dan pemegang izin kelola klaim ditolak saat memutus pajak.
--
-- Cara jalan (produksi, sesudah persetujuan):
--   docker exec -i accapi-postgres psql -U accapi -d accapi -v ON_ERROR_STOP=1 < docs/handover/RBAC_PRESET_CLAIM_TAX.sql
-- =====================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

WITH baru AS (
    INSERT INTO access_group (id, name, description, is_preset, created_at, updated_at)
    VALUES (gen_random_uuid()::text, 'Tax', 'Tim Tax: periksa dan putuskan PPN/PPh berkas klaim', true, now(), now())
    ON CONFLICT (name) DO NOTHING
    RETURNING id, name
)
INSERT INTO permission_audit_log (id, actor_user_id, actor_name, action, target_group_id, detail, created_at)
SELECT gen_random_uuid()::text, NULL, 'SQL RBAC_PRESET_CLAIM_TAX', 'group.create', id,
       jsonb_build_object('name', name, 'preset', true, 'sumber', 'docs/handover/RBAC_PRESET_CLAIM_TAX.sql'), now()
FROM baru;

WITH isi(kunci) AS (VALUES ('dashboard.view'), ('claim_workflow.view'), ('claim_workflow.tax_review')),
izin AS (
    INSERT INTO group_permission (group_id, permission_key)
    SELECT g.id, isi.kunci FROM isi JOIN access_group g ON g.name = 'Tax'
    ON CONFLICT DO NOTHING
    RETURNING group_id, permission_key
),
jejak AS (
    INSERT INTO permission_audit_log (id, actor_user_id, actor_name, action, target_group_id, detail, created_at)
    SELECT gen_random_uuid()::text, NULL, 'SQL RBAC_PRESET_CLAIM_TAX', 'group_permission.sync', group_id,
           jsonb_build_object('added', jsonb_agg(permission_key ORDER BY permission_key), 'removed', '[]'::jsonb,
                              'sumber', 'docs/handover/RBAC_PRESET_CLAIM_TAX.sql'), now()
    FROM izin GROUP BY group_id
    RETURNING target_group_id
)
SELECT (SELECT count(*) FROM izin) AS izin_disisipkan, (SELECT count(*) FROM jejak) AS audit;

COMMIT;

-- VERIFIKASI (baca-saja): hanya grup Tax yang memegang tax_review.
SELECT g.name, array_agg(p.permission_key ORDER BY p.permission_key) AS kunci
FROM access_group g JOIN group_permission p ON p.group_id = g.id
WHERE g.name = 'Tax' OR p.permission_key = 'claim_workflow.tax_review'
GROUP BY g.name ORDER BY g.name;
