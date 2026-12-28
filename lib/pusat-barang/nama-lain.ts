/*
 * Tujuan: Syarat SQL "barang ini pernah atau akan bernama ..." (P1.2, owner Q94, Q160C): nama lama dan baru pada rencana ganti nama yang disahkan, serta nama kemasan yang disahkan.
 * Caller: lib/pusat-barang/db (cariKode), app/api/items/search/route.ts. Dependensi: drizzle-orm. Main Functions: namaLain. Side Effects: tidak ada.
 */
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

export const namaLain = (kolomNo: SQLWrapper, pola: string): SQL => sql`(EXISTS (SELECT 1 FROM barang_ganti_nama gn WHERE gn.item_no = ${kolomNo} AND gn.status IN ('menunggu_stok', 'dijalankan', 'periksa', 'selesai')
    AND (gn.nama_lama ILIKE ${pola} OR gn.nama_baru ILIKE ${pola})) OR EXISTS (SELECT 1 FROM barang_kemasan bk WHERE bk.item_no = ${kolomNo} AND bk.status = 'sah' AND (bk.nama ILIKE ${pola} OR bk.kode_principal ILIKE ${pola})))`;
