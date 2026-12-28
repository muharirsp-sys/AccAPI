/*
 * Tujuan: Isian cek outlet NKA (owner 22 Des 2026, Q1154): ketersediaan, display, harga, promo. Order NKA lewat kantor pusat, jadi kunjungan outlet dinilai
 *   dari pemeriksaan ini dan tidak dihitung "tidak order".
 * Caller: ./Kunjungan.tsx (langkah Hasil kunjungan), app/(dashboard)/nka/Cek.tsx (dengan `foto` sendiri). Dependensi: lib/form-kontrol/saran-stok, ./FotoBukti, components/fiori.
 * Main Functions: CekOutletIsian. Side Effects: unggah foto lewat FotoBukti.
 */
"use client";

import type { ReactNode } from "react";
import { FormField } from "@/components/fiori/interactive";
import { BUTIR_OUTLET, HASIL_OUTLET, type CekOutlet } from "@/lib/form-kontrol/saran-stok";
import FotoBukti from "./FotoBukti";

export function CekOutletIsian({ isi, ubah, salesName, custName, foto }: { isi: CekOutlet[]; ubah: (isi: CekOutlet[]) => void; salesName: string; custName: string;
    /** Pengganti slot foto kunjungan untuk layar yang mengunggah lewat alamatnya sendiri. */ foto?: (label: string, url: string | null, simpan: (url: string) => void) => ReactNode }) {
    const ambil = (b: string): CekOutlet => isi.find((x) => x.butir === b) ?? { butir: b, hasil: "", catatan: null, fotoUrl: null };
    const set = (b: string, p: Partial<CekOutlet>) => ubah([...isi.filter((x) => x.butir !== b), { ...ambil(b), ...p }]);
    return (
        <section className="fi-panel grid gap-4" aria-labelledby="judul-cek-outlet">
            <h2 className="fi-title-3" id="judul-cek-outlet">Cek outlet</h2>
            {BUTIR_OUTLET.map((b) => {
                const x = ambil(b.kode);
                return (
                    <div key={b.kode} className="grid gap-2" style={{ borderTop: "1px solid var(--line)", paddingTop: 12 }}>
                        <FormField label={b.label} required>
                            {(a) => (
                                <select {...a} className="fi-input" value={x.hasil} onChange={(e) => set(b.kode, { hasil: e.target.value })}>
                                    <option value="">Pilih hasil</option>
                                    {HASIL_OUTLET.map((h) => <option key={h.kode} value={h.kode}>{h.label}</option>)}
                                </select>
                            )}
                        </FormField>
                        {x.hasil && x.hasil !== "sesuai" && (
                            <FormField label={`Catatan ${b.label.toLowerCase()}`} required>
                                {(a) => <input {...a} className="fi-input" maxLength={300} value={x.catatan ?? ""} onChange={(e) => set(b.kode, { catatan: e.target.value })} />}
                            </FormField>
                        )}
                        {b.foto && x.hasil && x.hasil !== "tidak_dicek" && (foto ? foto(b.label.toLowerCase(), x.fotoUrl, (url) => set(b.kode, { fotoUrl: url })) :
                            <FotoBukti label={`Ambil foto ${b.label.toLowerCase()}`} judulGagal="Foto belum terkirim." akibat="Butir ini belum berfoto." existingUrl={x.fotoUrl} luring
                                salesName={salesName} custName={custName} onPersist={async (url) => set(b.kode, { fotoUrl: url })} />
                        )}
                    </div>
                );
            })}
        </section>
    );
}
