// Unduhan lokal Incaso. Snapshot form yang diserahkan, bukan saldo hasil penagihan berikutnya.
import { PDFDocument, PageSizes, StandardFonts, grayscale } from "pdf-lib";

type Nota = { custName: string | null; custCode: string; nomor: string; tanggalFaktur: string | null;
    jatuhTempo: string | null; sisa: number; principle: string; dibuangPada: string | null };
type Form = { formId: number; salesName: string; salesCode: string; nota: Nota[] };
const tgl = (s: string | null) => s ? s.split("-").reverse().join("/") : "-";
const uang = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const aman = (s: string) => s.replace(/[^ -~\u00a0-\u00ff]/g, " ").replace(/\s+/g, " ").trim();

export async function formTagihanPdf(form: Form, tanggal: string) {
    const rows = form.nota.filter(n => !n.dibuangPada);
    if (!rows.length) throw Error("Tidak ada nota aktif untuk dicetak.");
    const doc = await PDFDocument.create();
    doc.setTitle(`Serah terima tagihan ${form.salesCode} • ${tanggal}`);
    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const [W,H] = PageSizes.A4;
    const total = (a: Nota[]) => uang(a.reduce((s,n) => s + Math.round(Number(n.sisa)*100), 0)/100);
    const singkat = rows.length <= 9;
    const batas = singkat ? 9 : 25;
    const halaman = Math.ceil(rows.length / batas);
    for (let i = 0; i < halaman; i++) {
        const p = doc.addPage(PageSizes.A4);
        const list = rows.slice(i*batas, (i+1)*batas);
        for (const copy of singkat ? [0,1] : [0]) {
            const x = 29, width = W-2*x, top = H - copy*H/2;
            const line = (x1:number,y1:number,x2:number,y2:number,thickness=0.45) =>
                p.drawLine({ start:{ x:x1,y:top-y1 },end:{ x:x2,y:top-y2 }, thickness, color:grayscale(0.35) });
            const txt = (s:string, left:number, y:number, max:number, size=9, strong=false, right=false) => {
                const font=strong?bold:regular;
                const value=aman(s);
                const actual=Math.min(size, size*max/Math.max(1,font.widthOfTextAtSize(value,size)));
                p.drawText(value,{x:left+(right?max-font.widthOfTextAtSize(value,actual):0),y:top-y,font,size:actual});
            };
            txt("CV SURYA PERKASA    /    INCASO",x,27,260,9,true);
            txt(`FT-${tanggal.replaceAll("-","")}-${form.formId}    |    ${i+1}/${halaman}`,x+260,27,width-260,9,true,true);
            line(x,34,x+width,34,1);
            txt("SERAH TERIMA NOTA TAGIHAN",x,52,316,14,true);
            txt(singkat ? (copy ? "ARSIP SALES" : "ARSIP INCASO") : "LEMBAR KENDALI",x+340,52,width-340,9,true,true);
            txt(`${form.salesCode}   /   ${form.salesName}   /   ${[...new Set(list.map(n=>n.principle))].join(", ")}`,x,67,395,9,true);
            txt(tgl(tanggal),x+400,67,width-400,10,true,true);
            const w=[22,98,152,36,58,88,width-454];
            let y=77;
            const baris=(isi:string[], tinggi:number, header=false) => {
                let a=x;
                if(header) p.drawRectangle({x,y:top-y-tinggi,width,height:tinggi,color:grayscale(0.91)});
                line(x,y,x+width,y);
                isi.forEach((v,j)=>{
                    line(a,y,a,y+tinggi);
                    txt(v,a+3,y+(tinggi+6)/2,w[j]-6,header?8:8.7,header,j===5);
                    a+=w[j];
                });
                line(a,y,a,y+tinggi);
                y+=tinggi;
            };
            baris(["No.","No. Nota","Nama Toko / Kode","Umur","Jatuh Tempo","Sisa Tagihan (Rp)","Paraf / Catatan"],18,true);
            list.forEach((n,k)=>{
                const umur=n.tanggalFaktur ? Math.floor((Date.parse(tanggal)-Date.parse(n.tanggalFaktur))/86400000) : null;
                baris([String(i*batas+k+1),n.nomor,`${n.custName ?? ""} (${n.custCode})`,umur===null?"-":`${umur} h`,tgl(n.jatuhTempo),uang(Number(n.sisa)),""],singkat?21:24);
            });
            line(x,y,x+width,y,0.9);
            txt(`${list.length} nota pada lembar ini    /    Umur dalam hari`,x,y+14,240,8.5);
            txt(`Subtotal Rp ${total(list)}`,x+245,y+14,width-245,10,true,true);
            txt(`Total form    ${rows.length} nota    /    Rp ${total(rows)}`,x,y+30,width,10,true);
            txt("Saya menerima nota fisik yang tercantum di lembar ini untuk ditagih dan dikembalikan kepada Incaso.",x,y+44,width,8.5);
            ["Diserahkan Incaso","Diterima Sales","Dikembalikan ke Incaso"].forEach((s,j)=>{
                const a=x+185*j;
                txt(s,a,y+60,156,8.5,true);line(a,y+91,a+150,y+91);txt("Nama, tanda tangan dan jam",a,y+101,155,7.5);
            });
        }
        if (singkat) p.drawLine({start:{x:16,y:H/2},end:{x:W-16,y:H/2},dashArray:[4,5],thickness:0.45});
    }
    return doc.save();
}
