import type { ReactNode } from 'react';

const MONITORING_CHECK_COMMAND = `id sentinel_ro && sudo test -s /home/sentinel_ro/.ssh/authorized_keys && echo OK`;

const GATEWAY_COMMAND = `sudo apt install -y git rclone
git clone --depth 1 https://github.com/syahrizal-as/laravel-rust /tmp/jagaserver-setup
sudo bash /tmp/jagaserver-setup/ops/access/install-target.sh`;

const OWNERSHIP_COMMAND = `# Ganti <user> dan <folder> sesuai kebutuhan. Kalau folder ini bukan punya app yang
# sudah jalan (misal bukan /var/www), bikin akun khusus dulu:
sudo useradd -r -M -s /usr/sbin/nologin jaga-transfer
sudo chown -R <user>:<user> <folder>`;

const INSTALL_COMMAND = `sudo bash /tmp/jagaserver-setup/ops/transfer/install-target.sh \\
    --allow-root /var/www/html --run-as www-data`;

function Command({ children }: { children: string }) {
    return (
        <pre className="mt-1.5 overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] text-slate-200">
            {children}
        </pre>
    );
}

function GuideLink({ href, children }: { href: string; children: ReactNode }) {
    return (
        <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-sky-600 hover:underline dark:text-sky-400"
        >
            {children}
        </a>
    );
}

function Step({ title, children }: { title: string; children: ReactNode }) {
    return (
        <li>
            <h3 className="font-semibold text-slate-900 dark:text-white">{title}</h3>
            <div className="mt-1 space-y-1.5">{children}</div>
        </li>
    );
}

export function TransferGuide({ defaultOpen }: { defaultOpen: boolean }) {
    return (
        <details
            open={defaultOpen}
            className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"
        >
            <summary className="cursor-pointer px-5 py-3.5 text-sm font-semibold text-slate-900 dark:text-white">
                Panduan dan Cara Kerja
            </summary>
            <div className="grid gap-8 border-t border-slate-200 p-5 text-xs leading-relaxed text-slate-600 lg:grid-cols-2 dark:border-slate-800 dark:text-slate-300">
                <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Cara kerja</h2>
                    <ol className="mt-3 list-decimal space-y-2 pl-4">
                        <li>JagaServer meminta server ini menjalankan rclone. File tidak lewat JagaServer.</li>
                        <li>Rclone mengirim file langsung dari server ini ke Google Drive.</li>
                        <li>Setelah terkirim, ukuran dan checksum file di Drive dicocokkan dengan aslinya.</li>
                        <li>Hanya file yang cocok yang dihapus dari server, sehingga disk menjadi lega.</li>
                    </ol>
                    <ul className="mt-4 list-disc space-y-2 pl-4">
                        <li>
                            Ini pemindahan satu arah, bukan sinkronisasi dua arah. Mengubah atau menghapus file di Drive
                            tidak mengubah apa pun di server.
                        </li>
                        <li>
                            Kalau koneksi putus atau kamu menekan Stop, file yang belum selesai tetap ada di server.
                            Jalankan lagi dengan pilihan yang sama untuk melanjutkan sisanya.
                        </li>
                        <li>
                            File yang sudah sama persis di Drive tidak dikirim ulang, tetapi tetap dihapus dari server.
                        </li>
                        <li>Kalau nama filenya sama tetapi isinya berbeda, versi dari server menimpa yang di Drive.</li>
                        <li>
                            Pemindahan hanya berjalan saat kamu memulainya, belum terjadwal otomatis. Satu server hanya
                            bisa menjalankan satu pemindahan dalam satu waktu.
                        </li>
                        <li>
                            Aplikasi yang masih membaca file dari folder ini tidak akan menemukannya lagi setelah
                            dipindah.
                        </li>
                    </ul>
                </div>

                <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Persiapan sekali saja</h2>
                    <ol className="mt-3 list-decimal space-y-4 pl-4">
                        <Step title="Pasang di server ini">
                            <ol className="list-[lower-alpha] space-y-3 pl-4">
                                <li>
                                    Pastikan server ini sudah terdaftar di JagaServer sebagai server biasa dan
                                    monitoringnya jalan. Transfer memakai akun <code>sentinel_ro</code> dan SSH key yang
                                    sama dengan monitoring. Kalau perintah ini tidak mencetak <code>OK</code>, server
                                    ini belum pernah disiapkan: buat dulu akun <code>sentinel_ro</code> beserta
                                    collector-nya, lalu tambahkan servernya di menu Servers sampai CPU, Memory, dan Disk
                                    tampil (bukan N/A). Baru lanjut ke langkah b.
                                    <Command>{MONITORING_CHECK_COMMAND}</Command>
                                </li>
                                <li>
                                    Pasang atau perbarui gateway dulu. Tanpa gateway, langkah d hanya mencetak WARNING
                                    dan JagaServer tidak bisa memanggil fitur transfer sama sekali.
                                    <Command>{GATEWAY_COMMAND}</Command>
                                </li>
                                <li>
                                    Pastikan folder sumber dimiliki user yang sama dengan <code>--run-as</code>. Untuk
                                    folder app yang sudah jalan, pakai user app-nya (misal <code>www-data</code>).
                                    <Command>{OWNERSHIP_COMMAND}</Command>
                                </li>
                                <li>
                                    Baru pasang helper transfer. Ganti <code>/var/www/html</code> dengan folder induk
                                    yang boleh diatur dari halaman, dan <code>www-data</code> dengan user dari langkah
                                    c.
                                    <Command>{INSTALL_COMMAND}</Command>
                                </li>
                            </ol>
                            <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                                Kalau langkah c dilewati, file tetap bisa tersalin ke Google Drive tapi TIDAK akan
                                terhapus dari server. Start Move nanti selalu berakhir Gagal walau datanya sudah aman di
                                Drive.
                            </p>
                        </Step>
                        <Step title="Buat Client ID dan Client Secret Google">
                            <ol className="list-[lower-alpha] space-y-1 pl-4">
                                <li>
                                    Buka{' '}
                                    <GuideLink href="https://console.cloud.google.com/">Google Cloud Console</GuideLink>
                                    , buat project, lalu aktifkan Google Drive API.
                                </li>
                                <li>
                                    Isi OAuth consent screen, pilih External, lalu tambahkan scope{' '}
                                    <code className="break-all">https://www.googleapis.com/auth/drive</code> di Data
                                    Access.
                                </li>
                                <li>Di Audience, tambahkan email Google tujuan sebagai test user.</li>
                                <li>
                                    Masih di Audience, klik Publish App. Dalam mode Testing, token habis setelah 7 hari.
                                    Kalau tombolnya mati, isi dulu alamat homepage dan privacy policy di Branding.
                                </li>
                                <li>
                                    Buat OAuth client bertipe Desktop app, lalu simpan Client ID dan Client Secret-nya.
                                </li>
                            </ol>
                            <p>
                                Rincian resminya ada di{' '}
                                <GuideLink href="https://rclone.org/drive/#making-your-own-client-id">
                                    dokumentasi rclone
                                </GuideLink>
                                .
                            </p>
                        </Step>
                        <Step title="Ambil token dari laptop">
                            <p>
                                Jalankan di laptop yang ada browsernya dan sudah terpasang rclone, lalu login ke akun
                                Google tujuan.
                            </p>
                            <Command>{'rclone authorize "drive" "CLIENT_ID" "CLIENT_SECRET"'}</Command>
                            <p>
                                Salin teks JSON yang muncul, dari <code>{'{'}</code> sampai <code>{'}'}</code>.
                                Perlakukan seperti password.
                            </p>
                        </Step>
                        <Step title="Isi pengaturan di halaman ini">
                            <p>
                                Owner menambahkan folder sumber dan akun Google Drive, lalu menekan Validasi sampai
                                muncul tulisan Terhubung. Kalau setelah memilih folder muncul peringatan merah soal izin
                                folder, jalankan perintah <code>chown</code> yang ditampilkan di server, lalu tekan Cek
                                ulang izin folder. Untuk akun Google kedua dan seterusnya, ulangi langkah 2 dan 3 dengan
                                akun itu, lalu tekan Tambah Akun dan beri nama remote yang berbeda.
                            </p>
                        </Step>
                    </ol>

                    <h2 className="mt-6 text-sm font-semibold text-slate-900 dark:text-white">Setiap kali memindah</h2>
                    <ol className="mt-3 list-decimal space-y-2 pl-4">
                        <li>Pilih folder, akun tujuan, dan rentang tanggal. Mulai dari rentang kecil dulu.</li>
                        <li>Jalankan Dry-Run dan baca daftar filenya di Live Log. Belum ada yang dipindah.</li>
                        <li>Tekan Start Move, lalu setujui lewat Telegram atau Access Control.</li>
                        <li>Pantau Live Log sampai statusnya Sukses, lalu cek filenya di Google Drive.</li>
                    </ol>
                </div>
            </div>
        </details>
    );
}
