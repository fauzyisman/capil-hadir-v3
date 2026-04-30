//Version 43 on 30 Apr 2026, 14:02
//https://script.google.com/macros/s/AKfycby7Y1znVtCW2TVlxebJK3r9NFRnT1NkR0yAaKYoZ9gVIbBO0wKuqtd2BLpt1_7enNMD/exec

/************** KONFIGURASI INTI (SESUAIKAN) **************/
const APP_KEY        = 'majene';
const SPREADSHEET_ID = '11lU4f6s5cMBMMEIftwr1B0mRQO4s8RFQ4kw82rWm1AI';
const FOLDER_ID      = '1XuISKcA79uKBEOOYmvZoGQ5YnXpRAN1o';
const TZ             = 'Asia/Makassar';

const ROLES = { REGULER:'reguler', PENJAGA_MALAM:'penjaga malam', KEBERSIHAN:'kebersihan' };

/************** ENTRY POINT **************/
function doPost(e) {
  try {
    const p = (e && e.parameter) || {};
   

    // CONFIG fetch (tanpa NIP/Nama)
    if (p.config === 'true') {
      const cfg = getConfigCached_();
      const resp = cfg.ok ? cfg : { ok:false, message:'Config not OK', code:'CONFIG_ERROR' };
      return logAndReturn(resp, { aksi:'CONFIG', serverTime:tsNow_() });
    }

    // Open sheets
    const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    const shPegawai = ss.getSheetByName('Pegawai');
    const shAbsen   = ss.getSheetByName('Absensi');
    if (!shPegawai || !shAbsen) {
      const resp = { ok:false, message:'❌ Sheet tidak ditemukan', code:'SHEET_NOT_FOUND', serverTime:tsNow_() };
      return logAndReturn(resp, { aksi:'SYSTEM' });
    }

    // Load config
    const CFG = getConfigCached_();
    if (!CFG.ok) {
      const resp = { ok:false, message:'❌ Config error: '+(CFG.error||''), code:'CONFIG_ERROR', serverTime:tsNow_() };
      return logAndReturn(resp, { aksi:'CONFIG' });
    }

    const SLOT_LIST = getSlotList_(CFG);
    // Params
    const nip         = (p.nip || '').trim();

    const status      = (p.status || '').toLowerCase(); // izin/sakit/pulang cepat
    const mode       = (p.mode || '').toUpperCase(); // FULL / PARTIAL
const tglMulai   = p.tglMulai || '';
const tglSelesai = p.tglSelesai || '';
    const ket         = p.keterangan || '';
    const riwayatOnly = p.riwayat === 'true';
    const force       = p.force === 'true';
    const checkOnly   = p.checkOnly === 'true';
    const apel        = (p.apel || '').toLowerCase() === 'true';

    const lat      = safeNum_(p.lat);
    const lng      = safeNum_(p.lng);
    const accuracy = safeNum_(p.accuracy);

    const fileBase64 = p.file || '';
    const fileType   = (p.fileType || '').toLowerCase();
    const fileName   = p.fileName || '';

    const selfieBase64 = p.selfie || '';
    const selfieType   = (p.selfieType || '').toLowerCase();
    const selfieName   = p.selfieName || 'selfie.jpg';

    // Waktu
    const now = new Date();
    const jamFull = Utilities.formatDate(now, TZ, 'HH:mm:ss');
    const tanggalFull = Utilities.formatDate(now, TZ, 'EEEE, dd MMMM yyyy');
    const jamHHmm = Utilities.formatDate(now, TZ, 'HH:mm');
    const jamTotal = toMinutes_(jamHHmm);

    // Pegawai
    const pegMap = getPegawaiCached_();
const peg = pegMap[nip];

const nama = peg ? peg.nama : '';
    
    if (!nama) {

  if(!checkNipFailLock_(nip,false)){
    return logAndReturn({
      ok:false,
      message:'⛔ NIP diblokir sementara (terlalu banyak percobaan).',
      code:'NIP_LOCKED',
      serverTime: jamFull
    }, { nip });
  }

  return logAndReturn({
    ok:false,
    message:'❌ NIP tidak terdaftar',
    code:'NIP_NOT_FOUND',
    serverTime: jamFull
  }, { nip });
}
checkNipFailLock_(nip,true);

const jadwal = peg && peg.jadwal ? String(peg.jadwal).toLowerCase() : 'full';
const role   = peg && peg.role ? String(peg.role).toLowerCase() : ROLES.REGULER;

    // Tanggal efektif
    const eff     = getTanggalEfektifDate_(now, TZ, role, ROLES);
    const tanggal = eff.tanggal;  // dd/MM/yyyy
    const hari    = eff.hari;
    // === WFH (CONFIG BASED) ===
const IS_WFH_DAY = (CFG.wfh_days || []).includes(hari);
const IS_WFH = CFG.wfh_enable && IS_WFH_DAY;

// === DINAS LUAR (override radius) ===
const dinasLuar = isDinasLuar_(tanggal, nip);
const IS_DINAS_LUAR = dinasLuar.active === true;
const IS_FLEX_LOCATION = IS_DINAS_LUAR || IS_WFH;


    const tanggalNum = parseInt(tanggal.split('/')[0],10);
    const isGenap = tanggalNum % 2 === 0;

    // Libur & jadwal
    const isKalenderLibur = isHariLibur_(tanggal) || ['Sabtu','Minggu'].includes(hari);
    const isKerjaTambahan = isKerjaTambahan_(tanggal);
    const isLiburKalenderFinal = isKerjaTambahan ? false : isKalenderLibur;

    const skipJadwal = (role===ROLES.PENJAGA_MALAM || role===ROLES.KEBERSIHAN);
    const bolehMasuk = skipJadwal ? true : (
      jadwal==='full' ||
      (jadwal==='tanggal genap' && (isGenap || ['Senin','Jumat'].includes(hari))) ||
      (jadwal==='tanggal ganjil' && (!isGenap || ['Senin','Jumat'].includes(hari)))
    );

    // RIWAYAT SAJA
    if (riwayatOnly) {
      if (role === ROLES.PENJAGA_MALAM) {
        const r1 = ambilRiwayatSingle_(ss, 'Absen_PenjagaMalam', nip, tanggal);
        const resp = { ok:true, message:r1.found?'📄 Riwayat berhasil dimuat.':'📭 Belum ada riwayat.', nama, role, riwayat:r1.riwayat, serverTime:jamFull };
        return logAndReturn(resp, { nip, nama, aksi:'RIWAYAT_SINGLE', lat, lng, accuracy });
      } else if (role === ROLES.KEBERSIHAN) {
        const r2 = ambilRiwayatSingle_(ss, 'Absen_Kebersihan', nip, tanggal);
        const resp = { ok:true, message:r2.found?'📄 Riwayat berhasil dimuat.':'📭 Belum ada riwayat.', nama, role, riwayat:r2.riwayat, serverTime:jamFull };
        return logAndReturn(resp, { nip, nama, aksi:'RIWAYAT_SINGLE', lat, lng, accuracy });
      } else {
        const r3 = ambilRiwayatHariIni_(shAbsen, nip, tanggal, TZ);
        r3.riwayat['Absen Apel'] = sudahApelHariIni_(ss, nip, tanggal) ? 'Sudah Apel' : '-';
        const resp = { ok:true, message:r3.found?'📄 Riwayat berhasil dimuat.':'📭 Belum ada riwayat.', nama, role, riwayat:r3.riwayat, serverTime:jamFull };
        return logAndReturn(resp, { nip, nama, aksi:'RIWAYAT_REGULER', lat, lng, accuracy });
      }
    }

        // PRE-CHECK (tanpa tulis)
if (checkOnly) {

  // =========================
  // 🔥 PRECHECK KHUSUS APEL (WAJIB DI ATAS)
  // =========================
  if (apel) {

    if (role !== ROLES.REGULER) {
      return logAndReturn({
        ok:false,
        warning:true,
        code:'APEL_ROLE_NOT_ALLOWED',
        message:'🚫 Apel tidak berlaku.',
        serverTime: jamFull
      }, { nip, nama });
    }

    const allowedDays = ['Senin','Selasa','Rabu','Kamis'];
    if (!allowedDays.includes(hari)) {
      return logAndReturn({
        ok:false,
        warning:true,
        code:'APEL_DAY_NOT_ALLOWED',
        message:'🚫 Apel hanya Senin–Kamis.',
        serverTime: jamFull
      }, { nip, nama });
    }

    if (!inWindow_(jamTotal, CFG.apel.start, CFG.apel.end)) {
      return logAndReturn({
        ok:false,
        warning:true,
        code:'APEL_TIME_WINDOW',
        message:'🚫 Diluar jam apel.',
        serverTime: jamFull
      }, { nip, nama });
    }

    // ✅ LANGSUNG LOLOS (JANGAN CEK SLOT)
    return logAndReturn({
      ok:true,
      code:'APEL_OK_PRECHECK',
      message:'✅ Valid apel',
      nama,
      serverTime: jamFull,
      serverDate: tanggalFull
    }, { nip, nama });
  }


  // 🔥 CEK SUDAH ABSEN (EARLY BLOCK)
const cek = ambilRiwayatHariIni_(shAbsen, nip, tanggal, TZ);

const sudahMasuk  = SLOT_LIST.includes('PAGI')   && cek.riwayat['Absen Masuk'] !== '-';
const sudahSiang  = SLOT_LIST.includes('SIANG')  && cek.riwayat['Absen Siang'] !== '-';
const sudahPulang = SLOT_LIST.includes('PULANG') && cek.riwayat['Absen Pulang'] !== '-';
// 🔥 AMBIL WINDOW RESMI (WAJIB)
const win = getWindowsFromConfig_(CFG, hari);
if (win && win.error) {
  return logAndReturn({
    ok:false,
    message: win.message,
    code:'CONFIG_ERROR',
    serverTime: jamFull
  }, { nip, nama, aksi:'CONFIG' });
}

// 🔥 DETEKSI SLOT SESUAI SISTEM
let slotNow = '';



if (between_(jamTotal, win.masukStart, win.masukEnd)) {
  slotNow = 'PAGI';
} 
else if (SLOT_LIST.includes('SIANG') && between_(jamTotal, win.siangStart, win.siangEnd)) {
  slotNow = 'SIANG';
} 
else if (between_(jamTotal, win.pulangStart, win.pulangEnd)) {
  slotNow = 'PULANG';
}

// 🚫 BLOCK
if (
  (slotNow === 'PAGI' && sudahMasuk) ||
  (slotNow === 'SIANG' && sudahSiang) ||
  (slotNow === 'PULANG' && sudahPulang)
){
  return logAndReturn({
    ok:false,
    code:'SUDAH_ABSEN',
    message:'⚠️ Anda sudah absen pada slot ini.',
    riwayat: cek.riwayat,
    serverTime: jamFull
  }, { nip, nama, aksi:'PRECHECK_BLOCK' });
}

const allFilled = (SLOT_LIST || []).every(slot => {
  if (slot === 'PAGI') return sudahMasuk;
  if (slot === 'SIANG') return sudahSiang;
  if (slot === 'PULANG') return sudahPulang;
});

if (slotNow === '' && allFilled) {
  return logAndReturn({
    ok:false,
    code:'SUDAH_ABSEN',
    message:'⚠️ Anda sudah memiliki riwayat absen hari ini.',
    riwayat: cek.riwayat,
    serverTime: jamFull
  }, { nip, nama, aksi:'PRECHECK_BLOCK' });
}

 else {

    if ((!bolehMasuk || isLiburKalenderFinal) && !skipJadwal && !force) {
      const namaLibur = isLiburKalenderFinal ? getNamaHariLibur_(tanggal) : '';

      const resp = {
        ok:false,
        warning:true,
        code:'OUT_OF_SCHEDULE',
        message:`⚠️ Hari ini ${hari}${namaLibur ? ' ('+namaLibur+')' : ''}, bukan jadwal kerja Anda.`,
        serverTime:jamFull
      };

      return logAndReturn(resp, { nip, nama, aksi:'REGULER_PRECHECK', lat, lng, accuracy });
    }
  }

  const resp = {
    ok:true,
    warning:false,
    code:'PRECHECK_OK',
    message:'✅ Valid, lanjutkan.',
    nama:nama,
    serverTime:jamFull,
    serverDate:tanggalFull
  };

  return logAndReturn(resp, { nip, nama, aksi: apel?'APEL_PRECHECK':'REGULER_PRECHECK', lat, lng, accuracy });
}

        // ===== RATE LIMIT =====
if(nip){
  if(!checkRateLimit_(nip)){
    return logAndReturn({
      ok:false,
      message:'⛔ Terlalu banyak percobaan. Tunggu 1 menit.',
      code:'RATE_LIMIT',
      serverTime: jamFull
    }, { nip, nama, aksi:'RATE_LIMIT' });
  }
}


// PENGAJUAN IZIN / SAKIT / PULANG CEPAT (SLOT-BASED)
if (['izin','sakit','pulang cepat'].includes(status)) {

  const shIzin = ss.getSheetByName('Izin') || ss.insertSheet('Izin');
  ensureHeader_(shIzin, [
    'Timestamp','Tanggal','NIP','Nama',
    'Slot','Jenis','Keterangan','BuktiURL','Status'
  ]);

  let inserted = 0;

  const buktiUrl = fileBase64
    ? uploadToDrive_(fileBase64, fileType||'application/octet-stream',
        `${nip}_${tanggal}_${sanitizeFileName_(fileName||'bukti')}`)
    : '';

  // ================================
  // PARTIAL / PULANG CEPAT
  // ================================
  if (mode === 'PARTIAL' || status === 'pulang cepat') {

   let slotIzin = (p.slot || '').toUpperCase();
if (status === 'pulang cepat') slotIzin = 'PULANG';

// 🔥 CEK ABSENSI PER SLOT
const cek = ambilRiwayatHariIni_(shAbsen, nip, tanggal, TZ);

const SLOT_MAP = {
  PAGI:   cek.riwayat['Absen Masuk'],
  SIANG:  cek.riwayat['Absen Siang'],
  PULANG: cek.riwayat['Absen Pulang']
};

// 🚫 blok jika slot sudah diisi
if (SLOT_MAP[slotIzin] !== '-') {
  return logAndReturn({
    ok:false,
    code:'IZIN_DENIED_SLOT_FILLED',
    message:`❌ Anda sudah absen pada slot ${slotIzin}, tidak bisa mengajukan izin.`,
    serverTime: jamFull
  }, { nip, nama, aksi:'IZIN_BLOCK' });
}




    if (!SLOT_LIST.includes(slotIzin)) {
      return logAndReturn({
        ok:false,
        message:'❌ Slot tidak valid.',
        code:'INVALID_SLOT',
        serverTime:jamFull
      }, { nip, nama, aksi:'IZIN' });
    }

if (!getIzinSlotAnyStatus_(tanggal, nip, slotIzin)) {

  shIzin.appendRow([
    new Date(),
    tanggal,
    nip,
    nama,
    slotIzin,
    status.toUpperCase(),
    ket,
    buktiUrl,
    'PENDING'
  ]);

  clearAllCache_();

  return logAndReturn({
    ok:true,
    code:'IZIN_PARTIAL_RECORDED',
    message:`📌 Izin ${status} untuk slot ${slotIzin} berhasil diajukan.`,
    serverTime: jamFull
  }, { nip, nama, aksi:'IZIN_PARTIAL' });
}return logAndReturn({
  ok:false,
  code:'IZIN_ALREADY_EXISTS',
  message:`⚠️ Slot ${slotIzin} sudah pernah diajukan.`,
  serverTime: jamFull
}, { nip, nama, aksi:'IZIN_PARTIAL' });
  }

  // ================================
  // FULL (MULTI DAY SUPPORT)
  // ================================
if (mode === 'FULL' && tglMulai && tglSelesai) {

  const start = new Date(tglMulai + 'T00:00:00');
  const end   = new Date(tglSelesai + 'T00:00:00');

  if (start > end) {
    return logAndReturn({
      ok:false,
      message:'❌ Tanggal selesai tidak boleh lebih kecil dari tanggal mulai.',
      code:'INVALID_DATE_RANGE',
      serverTime:jamFull
    }, { nip, nama, aksi:'IZIN' });
  }

  for (let d = new Date(start); d <= end; d.setDate(d.getDate()+1)) {

    const tglLoop = Utilities.formatDate(d, TZ, 'dd/MM/yyyy');

    SLOT_LIST.forEach(slotLoop => {
// 🔥 CEK ABSENSI PER SLOT (SKIP YANG SUDAH ABSEN)
const cek = ambilRiwayatHariIni_(shAbsen, nip, tglLoop, TZ);

const SLOT_MAP = {
  PAGI:   cek.riwayat['Absen Masuk'],
  SIANG:  cek.riwayat['Absen Siang'],
  PULANG: cek.riwayat['Absen Pulang']
};

if (SLOT_MAP[slotLoop] !== '-') {
  return; // lewati slot ini
}
      if (!getIzinSlotAnyStatus_(tglLoop, nip, slotLoop)) {

        shIzin.appendRow([
          new Date(),
          tglLoop,
          nip,
          nama,
          slotLoop,
          status.toUpperCase(),
          ket,
          buktiUrl,
          'PENDING'
        ]);

        inserted++;

      }

    });

  } // ✅ WAJIB ADA

  // ✅ LANJUT LOGIC DI SINI (DI DALAM IF)
  if (inserted > 0) {
    clearAllCache_();
  }

  if (inserted === 0) {
    clearAllCache_();
    return logAndReturn({
      ok:false,
      message:'⚠️ Tidak ada data yang ditambahkan.',
      code:'IZIN_SKIPPED',
      serverTime:jamFull
    }, { nip, nama, aksi:'IZIN' });
  }

  return logAndReturn({
    ok:true,
    message:`📌 ${inserted} slot izin berhasil diajukan.`,
    code:'IZIN_MULTI_RECORDED',
    serverTime:jamFull
  }, { nip, nama, aksi:'IZIN_MULTI' });

} 
}

// VALIDASI GEO (DINAS LUAR = OVERRIDE)
if (!IS_FLEX_LOCATION) {
  if (Number.isFinite(lat)&&Number.isFinite(lng)) {
    const distance = haversine_(lat,lng,CFG.office.lat,CFG.office.lng);
// 🔥 CEK JARAK DULU
if (CFG.geo.max_radius_m && distance>CFG.geo.max_radius_m && !force) {
  const resp = {
    ok:false,
    warning:true,
    code:'GEO_OUT_OF_RADIUS',
    message:`📍 Di luar radius (${Math.round(distance)} m). Maks ${CFG.geo.max_radius_m} m`,
    serverTime:jamFull
  };
  return logAndReturn(resp, { nip, nama, aksi:'GEO_CHECK', lat, lng, accuracy });
}

// 🔥 BARU CEK AKURASI
if (Number.isFinite(accuracy) && CFG.geo.max_accuracy_m && accuracy>CFG.geo.max_accuracy_m && !force) {
  const resp = {
    ok:false,
    warning:true,
    code:'GEO_ACCURACY_WEAK',
    message:`📶 Akurasi GPS lemah (${Math.round(accuracy)} m).`,
    serverTime:jamFull
  };
  return logAndReturn(resp, { nip, nama, aksi:'GEO_CHECK', lat, lng, accuracy });
}}
}




    // APEL (reguler; tanpa selfie)
    if (apel) {
      if (role!==ROLES.REGULER) {
        const resp = { ok:false, message:'🚫 Apel hanya untuk pegawai reguler.', code:'APEL_ROLE_NOT_ALLOWED', serverTime:jamFull };
        return logAndReturn(resp, { nip, nama, aksi:'APEL', lat, lng, accuracy });
      }
      const allowedDays = ['Senin','Selasa','Rabu','Kamis'];
      if (!allowedDays.includes(hari)) {
        const resp = { ok:false, message:'🚫 Apel hanya Senin–Kamis.', code:'APEL_DAY_NOT_ALLOWED', serverTime:jamFull };
        return logAndReturn(resp, { nip, nama, aksi:'APEL', lat, lng, accuracy });
      }
      if (!inWindow_(jamTotal, CFG.apel.start, CFG.apel.end)) {
        const jamApel = `${CFG.apel.start}–${CFG.apel.end}`;
        const resp = { ok:false, message:`🚫 Apel hanya pada ${jamApel} Wita.`, code:'APEL_TIME_WINDOW', serverTime:jamFull };
        return logAndReturn(resp, { nip, nama, aksi:'APEL', lat, lng, accuracy });
      }
      const shApel = ss.getSheetByName('Absen_Apel') || ss.insertSheet('Absen_Apel');
      ensureHeader_(shApel, ['Timestamp','NIP','Nama','Jam','Lat','Lng','Accuracy']);
      const sudahApel = sudahApelHariIni_(ss, nip, tanggal);
      if (sudahApel) {
        const resp = { ok:false, message:'⚠️ Anda sudah absen apel hari ini.', code:'APEL_ALREADY_DONE', serverTime:jamFull };
        return logAndReturn(resp, { nip, nama, aksi:'APEL', lat, lng, accuracy });
      }
      shApel.appendRow([new Date(), nip, nama, jamHHmm, lat||'', lng||'', accuracy||'' ]);
      clearAllCache_();
      const resp = { ok:true, message:`✅ Apel berhasil pukul ${jamHHmm}`, code:'APEL_OK', nama, role, serverTime:jamFull };
      return logAndReturn(resp, { nip, nama, aksi:'APEL', lat, lng, accuracy });
    }

    /************** ABSEN 1x (PENJAGA MALAM & KEBERSIHAN) **************/
    if (role === ROLES.PENJAGA_MALAM || role === ROLES.KEBERSIHAN) {
      const sheetName = (role === ROLES.PENJAGA_MALAM) ? 'Absen_PenjagaMalam' : 'Absen_Kebersihan';
      const shSingle = ss.getSheetByName(sheetName) || ss.insertSheet(sheetName);
      ensureHeader_(shSingle, ['Timestamp','NIP','Nama','Jam','Lat','Lng','Accuracy','SelfieURL']);

      const dataSingle = shSingle.getDataRange().getValues();
      const sudahSingle = dataSingle.slice(1).some(rec => {
        const tgl = Utilities.formatDate(new Date(rec[0]), TZ, 'dd/MM/yyyy');
        return tgl === tanggal && String(rec[1]) === nip;
      });
      if (sudahSingle) {
        const resp = { ok:false, message:'⚠️ Anda sudah absen hari ini.', code:'ALREADY_CHECKED_IN', serverTime:jamFull };
        return logAndReturn(resp, { nip, nama, aksi:'SINGLE', lat, lng, accuracy });
      }

      if (CFG.upload.selfie_required && !isImageMime_(selfieType)) {
        const resp = { ok:false, message:'📸 Selfie harus berupa gambar.', code:'SELFIE_MIME_INVALID', serverTime:jamFull };
        return logAndReturn(resp, { nip, nama, aksi:'SINGLE', lat, lng, accuracy });
      }
      if (CFG.upload.selfie_required && tooBig_(selfieBase64, (CFG.upload.max_selfie_mb||5))) {
        const resp = { ok:false, message:`📸 Selfie terlalu besar (> ${CFG.upload.max_selfie_mb||5}MB).`, code:'SELFIE_TOO_LARGE', serverTime:jamFull };
        return logAndReturn(resp, { nip, nama, aksi:'SINGLE', lat, lng, accuracy });
      }

      const selfieUrl = selfieBase64
        ? uploadToDrive_(selfieBase64, selfieType||'image/jpeg', `${nip}_${tanggal}_SELFIE_${jamFull.replace(/[:]/g,'-')}_${sanitizeFileName_(selfieName)}`)
        : '';

      shSingle.appendRow([new Date(), nip, nama, jamHHmm, lat||'', lng||'', accuracy||'', selfieUrl ]);
      clearAllCache_();
      const resp = { ok:true, message:`✅ Kehadiran tercatat pukul ${jamHHmm}`, code:'SINGLE_OK', nama, role, riwayat:{ 'Kehadiran': jamHHmm }, serverTime:jamFull };
      return logAndReturn(resp, { nip, nama, aksi:'SINGLE', lat, lng, accuracy, note:selfieUrl||'' });
    }

/************** ABSEN REGULER **************/

return handleReguler_({
  ss,
  shAbsen,
  CFG,
  nip,
  nama,
  role,
  hari,
  tanggal,
  eff,
  jamHHmm,
  jamFull,
  jamTotal,
  lat,
  lng,
  accuracy,
  selfieBase64,
  selfieType,
  selfieName,
  IS_FLEX_LOCATION,
    SLOT_LIST
});

  } catch (err) {
    return logAndReturn(
      {
        ok:false,
        message:'❌ Terjadi kesalahan server.',
        code:'SERVER_ERROR',
        serverTime: tsNow_()
      },
      { aksi:'SYSTEM_ERROR', note: err && err.stack ? err.stack : String(err) }
    );
  }
 }



/************** LOGGING **************/

function logAndReturn(resp, ctx) {
  try {
    logEvent_(
      (ctx && ctx.nip) || '',
      (ctx && ctx.nama) || '',
      (ctx && ctx.aksi) || '',
      resp.code || '',
      resp.message || '',
      !!resp.ok,
      (ctx && ctx.lat),
      (ctx && ctx.lng),
      (ctx && ctx.accuracy),
      resp.serverTime || (ctx && ctx.serverTime) || '',
      (ctx && ctx.note) || ''
    );
  } catch (_e) {}
  return jsonOut(resp);
}

function logEvent_(nip, nama, aksi, code, message, ok, lat, lng, accuracy, serverTime, note) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sh = ss.getSheetByName('Logs') || ss.insertSheet('Logs');
  ensureHeader_(sh, ['Timestamp','NIP','Nama','Aksi','Code','Message','OK','Lat','Lng','Accuracy','ServerTime','Note']);
  sh.appendRow([new Date(), nip||'', nama||'', aksi||'', code||'', message||'', ok, lat||'', lng||'', accuracy||'', serverTime||'', note||'']);
}

function tsNow_(){ return Utilities.formatDate(new Date(), TZ, 'HH:mm:ss'); }

/************** CONFIG & WINDOWS **************/
function getConfig_(){

  
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sh = ss.getSheetByName('Config');
  if (!sh) return { ok:false, error:"Sheet 'Config' tidak ditemukan" };

  const rows = sh.getDataRange().getValues();
  const kv = {};

  rows.forEach(r => {
    const k = String(r[0]||'').trim();
    let v = r[1];
    if (v instanceof Date) v = Utilities.formatDate(v, TZ, 'HH:mm');
    else v = String(v||'').trim();
    if (k) kv[k] = v;
  });

  const toNum  = (s,d=null)=>{ const n=Number(s); return Number.isFinite(n)?n:d; };
  const toBool = (s,d=false)=>{
    const t=String(s||'').toLowerCase();
    if(['true','1','yes','y'].includes(t)) return true;
    if(['false','0','no','n'].includes(t)) return false;
    return d;
  };

const cfg = {
  ok: true,
  office: {
    lat: toNum(kv['OFFICE_LAT']),
    lng: toNum(kv['OFFICE_LNG'])
  },
  geo: {
    max_radius_m:   toNum(kv['MAX_RADIUS_M'], 50),
    max_accuracy_m: toNum(kv['MAX_ACCURACY_M'], 75)
  },
  apel: {
    start: kv['APEL_START'] || '07:30',
    end:   kv['APEL_END']   || '08:00'
  },
  upload: {
    selfie_required: toBool(kv['SELFIE_REQUIRED'], true),
    max_selfie_mb:   toNum(kv['MAX_SELFIE_MB'], 5),
    max_bukti_mb:    toNum(kv['MAX_BUKTI_MB'], 10)
  },

enable_siang: toBool(kv['ENABLE_SIANG'], false),

wfh_enable: toBool(kv['WFH_ENABLE'], false),

wfh_days: (kv['WFH_DAYS'] || '')
  .split(',')
  .map(x => x.trim())
  .filter(Boolean),

  policy: {
    allow_late_absen: toBool(kv['ALLOW_LATE_ABSEN'], false)
  }
};


  cfg.win_simple = {
    SENKAM: {
      masukStart:  kv['SENKAM_MASUK_START'],
      masukEnd:    kv['SENKAM_MASUK_END'],
      siangStart:  kv['SENKAM_SIANG_START'],
      siangEnd:    kv['SENKAM_SIANG_END'],
      pulangStart: kv['SENKAM_PULANG_START'],
      pulangEnd:   kv['SENKAM_PULANG_END']
    },
    JUMAT: {
      masukStart:  kv['JUM_MASUK_START'],
      masukEnd:    kv['JUM_MASUK_END'],
      siangStart:  kv['JUM_SIANG_START'],
      siangEnd:    kv['JUM_SIANG_END'],
      pulangStart: kv['JUM_PULANG_START'],
      pulangEnd:   kv['JUM_PULANG_END']
    }
  };

  if (cfg.office.lat == null || cfg.office.lng == null) {
    cfg.ok = false;
    cfg.error = "OFFICE_LAT / OFFICE_LNG belum diisi di sheet Config.";
  }

  return cfg;
}




function getWindowsFromConfig_(CFG, hari){

  const w = CFG.win_simple || {};
  const isJumat = (hari === 'Jumat');
  const src = isJumat ? w.JUMAT : w.SENKAM;

// ✅ VALIDASI SIANG (ANTI SILENT BUG)
if (CFG.enable_siang === true) {

  if (!src?.siangStart || !src?.siangEnd) {
return {
  error: true,
  message: `Config SIANG belum lengkap untuk hari ${hari}`
};

  }

}

  const toM = v => v ? toMinutes_(v) : null;

  return {
    masukStart:  toM(src?.masukStart),
    masukEnd:    toM(src?.masukEnd),
    siangStart:  toM(src?.siangStart),
    siangEnd:    toM(src?.siangEnd),
    pulangStart: toM(src?.pulangStart),
    pulangEnd:   toM(src?.pulangEnd)
  };
}

function handleLateSlot_(params) {
  const {
    shAbsen, ss, nip, nama, tanggal, jamHHmm, jamFull,
    slotObj, rowIndex, existingRow, selfieBase64,
    selfieType, selfieName, CFG, lat, lng, accuracy
  } = params;

  const row = rowIndex + 1;

   // 🔒 ANTI DUPLICATE
  if (existingRow[slotObj.timeCol-1]) {
    return {
      error:'ALREADY_FILLED',
      msg:`⚠️ ${slotObj.jenis} sudah dilakukan sebelumnya.`
    };
  }

  if (!existingRow[slotObj.timeCol-1]) {
    shAbsen.getRange(row, slotObj.timeCol)
      .setNumberFormat('@STRING@')
      .setValue(jamHHmm);
  }
  // STATUS TELAT PER SLOT
if (slotObj.timeCol === 4) shAbsen.getRange(row,8).setValue('TELAT');
if (slotObj.timeCol === 5) shAbsen.getRange(row,9).setValue('TELAT');
if (slotObj.timeCol === 6) shAbsen.getRange(row,10).setValue('TELAT');

// 🔒 JANGAN UBAH STATUS JIKA SUDAH HADIR

  // Upload selfie (jika wajib)
  if (CFG.upload.selfie_required) {

    if (!isImageMime_(selfieType)) {
      return { error:'SELFIE_MIME_INVALID', msg:'📸 Selfie harus berupa gambar.' };
    }

    if (tooBig_(selfieBase64, (CFG.upload.max_selfie_mb||5))) {
      return { error:'SELFIE_TOO_LARGE', msg:`📸 Selfie terlalu besar (> ${CFG.upload.max_selfie_mb||5}MB).` };
    }

    const selfieUrl = selfieBase64
      ? uploadToDrive_(
          selfieBase64,
          selfieType || 'image/jpeg',
          `${nip}_${tanggal}_${slotObj.jenis.replace(' ','').toUpperCase()}_LATE_${jamFull.replace(/[:]/g,'-')}_${sanitizeFileName_(selfieName)}`
        )
      : '';

    if (selfieUrl) {
      shAbsen.getRange(row, slotObj.selfieCol).setValue(selfieUrl);
    }
  }

  const ketCell = shAbsen.getRange(row,7);
  const oldKet = String(ketCell.getValue() || '');
  const frag = `Telat absen (${slotObj.jenis})`;
  ketCell.setValue(oldKet ? oldKet + '; ' + frag : frag);

  const rAll = ambilRiwayatHariIni_(shAbsen, nip, tanggal, TZ);
  rAll.riwayat['Absen Apel'] =
    sudahApelHariIni_(ss, nip, tanggal) ? 'Sudah Apel' : '-';

  rAll.riwayat[slotObj.jenis] = jamHHmm;

  return {
    success:true,
    riwayat:rAll.riwayat
  };
}

function handleReguler_(ctx) {

const {
  ss, shAbsen, CFG,
  nip, nama, role, hari, tanggal, eff,
  jamHHmm, jamFull, jamTotal,
  lat, lng, accuracy,
  selfieBase64, selfieType, selfieName
} = ctx;

const { SLOT_LIST, IS_FLEX_LOCATION } = ctx;

const win = getWindowsFromConfig_(CFG, hari);

if (win && win.error) {
  return logAndReturn({
    ok:false,
    message: win.message,
    code:'CONFIG_ERROR',
    serverTime: jamFull
  }, { nip, nama, aksi:'CONFIG' });
}



const izinHariIni = SLOT_LIST
  .map(s => getIzinSlot_(tanggal, nip, s))
  .filter(Boolean);

  if (izinHariIni.length === SLOT_LIST.length) {
    return logAndReturn(
      {
        ok:false,
        message:'🚫 Anda memiliki izin penuh yang disetujui hari ini.',
        code:'IZIN_FULL_DAY',
        serverTime: jamFull
      },
      { nip, nama, aksi:'REGULER' }
    );
  }

  let jenis='', timeCol=0, selfieCol=0;
  

if (between_(jamTotal, win.masukStart, win.masukEnd)) {
  jenis='Absen Masuk'; timeCol=4; selfieCol=11;
}
else if (SLOT_LIST.includes('SIANG') && between_(jamTotal, win.siangStart, win.siangEnd)) {
  jenis='Absen Siang'; timeCol=5; selfieCol=12;
}
else if (between_(jamTotal, win.pulangStart, win.pulangEnd)) {
  jenis='Absen Pulang'; timeCol=6; selfieCol=13;
}
  else {
    return handleRegulerOutsideWindow_(ctx, win);
  }

  // === CEK IZIN SLOT SPESIFIK ===
  const SLOT_MAP_REVERSE = {
    4:'PAGI',
    5:'SIANG',
    6:'PULANG'
  };

  const slotKey = SLOT_MAP_REVERSE[timeCol];
  const izinApproved = getIzinSlot_(tanggal, nip, slotKey);

  if (izinApproved) {
    return logAndReturn(
      {
        ok:false,
        message:`🚫 Anda sudah memiliki ${izinApproved.jenis} yang disetujui untuk ${jenis}.`,
        code:'IZIN_ALREADY_APPROVED',
        serverTime: jamFull
      },
      { nip, nama, aksi:jenis }
    );
  }

  // === DALAM WINDOW NORMAL ===
  const lock = LockService.getScriptLock();
if (!lock.tryLock(5000)) {
  return logAndReturn({
    ok:false,
    message:'⛔ Sistem sedang sibuk, coba lagi.',
    code:'LOCK_TIMEOUT',
    serverTime: jamFull
  }, { nip, nama });
}

try {

  let idx = findRowIndex_(shAbsen, nip, tanggal);

  if (idx < 0) {
    shAbsen.appendRow([eff.dateObj,nip,nama,'','','','','','','','','','']);
    clearAllCache_();
    idx = shAbsen.getLastRow()-1;
  }

  const row = idx + 1;
  const existing = shAbsen.getRange(row,1,1,13).getValues()[0];

  if (existing[timeCol-1]) {
    return logAndReturn(
      {
        ok:false,
        message:`⚠️ ${jenis} sudah dilakukan sebelumnya.`,
        code:'ALREADY_FILLED',
        serverTime:jamFull
      },
      { nip, nama, aksi:jenis, lat, lng, accuracy }
    );
  }

  shAbsen.getRange(row,timeCol)
    .setNumberFormat('@STRING@')
    .setValue(jamHHmm);

  // STATUS
  if (timeCol === 4) shAbsen.getRange(row,8).setValue('HADIR');
  if (timeCol === 5) shAbsen.getRange(row,9).setValue('HADIR');
  if (timeCol === 6) shAbsen.getRange(row,10).setValue('HADIR');

  // SELFIE
  if (CFG.upload.selfie_required) {

    if (!isImageMime_(selfieType))
      return logAndReturn(
        { ok:false, message:'📸 Selfie harus berupa gambar.', code:'SELFIE_MIME_INVALID', serverTime:jamFull },
        { nip, nama, aksi:jenis }
      );

    if (tooBig_(selfieBase64, (CFG.upload.max_selfie_mb||5)))
      return logAndReturn(
        { ok:false, message:`📸 Selfie terlalu besar (> ${CFG.upload.max_selfie_mb||5}MB).`, code:'SELFIE_TOO_LARGE', serverTime:jamFull },
        { nip, nama, aksi:jenis }
      );

    const selfieUrl = selfieBase64
      ? uploadToDrive_(
          selfieBase64,
          selfieType||'image/jpeg',
          `${nip}_${tanggal}_${jenis.replace(' ','').toUpperCase()}_${jamFull.replace(/[:]/g,'-')}_${sanitizeFileName_(selfieName)}`
        )
      : '';

    if (selfieUrl)
      shAbsen.getRange(row,selfieCol).setValue(selfieUrl);
  }

  const riwayat = ambilRiwayatHariIni_(shAbsen, nip, tanggal, TZ);
  riwayat.riwayat['Absen Apel'] =
    sudahApelHariIni_(ss, nip, tanggal) ? 'Sudah Apel' : '-';

  return logAndReturn(
    {
      ok:true,
      message:`✅ ${jenis} berhasil pukul ${jamHHmm}`,
      code:'REGULER_OK',
      nama,
      role,
      riwayat:riwayat.riwayat,
      serverTime:jamFull
    },
    { nip, nama, aksi:jenis, lat, lng, accuracy }
  );

} finally {
  lock.releaseLock();
}}
function handleRegulerOutsideWindow_(ctx, win) {

const {
  ss, shAbsen, CFG,
  nip, nama, role, hari, tanggal, eff,
  jamHHmm, jamFull, jamTotal,
  lat, lng, accuracy,
  selfieBase64, selfieType, selfieName
} = ctx;

const { SLOT_LIST, IS_FLEX_LOCATION } = ctx;

// === CEK IZIN HARI INI (BLOCK TELAT JUGA) ===
const izinHariIni = SLOT_LIST
  .map(s => getIzinSlot_(tanggal, nip, s))
  .filter(Boolean);

if (izinHariIni.length === SLOT_LIST.length) {
  return logAndReturn(
    {
      ok:false,
      message:'🚫 Anda memiliki izin penuh yang disetujui hari ini.',
      code:'IZIN_FULL_DAY',
      serverTime: jamFull
    },
    { nip, nama, aksi:'REGULER' }
  );
}
  // === VALIDASI GEO DULU ===
// === VALIDASI GEO (kecuali dinas luar) ===


if (!IS_FLEX_LOCATION) {

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return logAndReturn(
      {
        ok:false,
        message:'📍 Lokasi tidak valid. Pastikan GPS aktif dan izin lokasi diberikan.',
        code:'GEO_LOCATION_INVALID',
        serverTime: jamFull
      },
      { nip, nama, aksi:'REGULER', lat, lng, accuracy }
    );
  }

  const dist = haversine_(lat, lng, CFG.office.lat, CFG.office.lng);

  if (CFG.geo.max_radius_m && dist > CFG.geo.max_radius_m) {
    return logAndReturn(
      { ok:false, message:`📍 Di luar radius kantor.`, code:'GEO_OUT_OF_RADIUS', serverTime:jamFull },
      { nip, nama, aksi:'REGULER', lat, lng, accuracy }
    );
  }

  if (CFG.geo.max_accuracy_m && accuracy > CFG.geo.max_accuracy_m) {
    return logAndReturn(
      { ok:false, message:`📶 Akurasi GPS lemah (${Math.round(accuracy)} m).`, code:'GEO_ACCURACY_WEAK', serverTime:jamFull },
      { nip, nama, aksi:'REGULER', lat, lng, accuracy }
    );
  }
}

  // 🔒 GLOBAL LATE LOCK
if (CFG?.policy?.allow_late_absen !== true) {
  return logAndReturn(
    {
      ok:false,
      message:'⛔ Waktu absen sudah berakhir.',
      code:'WINDOW_CLOSED',
      serverTime: jamFull
    },
    { nip, nama, aksi:'REGULER', lat, lng, accuracy }
  );
}


const slots = (SLOT_LIST || []).map(slot => {

  if (slot === 'PAGI') {
    return { jenis:'Absen Masuk', start:win.masukStart, end:win.masukEnd, timeCol:4, selfieCol:11 };
  }

  if (slot === 'SIANG') {
    return { jenis:'Absen Siang', start:win.siangStart, end:win.siangEnd, timeCol:5, selfieCol:12 };
  }

  if (slot === 'PULANG') {
    return { jenis:'Absen Pulang', start:win.pulangStart, end:win.pulangEnd, timeCol:6, selfieCol:13 };
  }

  return null; // ✅ guard

}).filter(Boolean); // ✅ buang null

  const prevSlot = [...slots].reverse().find(s => 
  s.end != null && Number.isFinite(s.end) && jamTotal > s.end
);

  // === JIKA ADA SLOT SEBELUMNYA (TELAT) ===
  if (prevSlot) {

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
  return logAndReturn({
    ok:false,
    message:'⛔ Sistem sedang sibuk, coba lagi.',
    code:'LOCK_TIMEOUT',
    serverTime: jamFull
  }, { nip, nama });
}

  try {

    let idx = findRowIndex_(shAbsen, nip, tanggal);
    if (idx < 0) {
      shAbsen.appendRow([eff.dateObj,nip,nama,'','','','','','','','','','']);
      clearAllCache_();
      idx = shAbsen.getLastRow()-1;
    }

    const existing = shAbsen.getRange(idx+1,1,1,13).getValues()[0];

    const allFilled = (SLOT_LIST || []).every(slot => {
      if (slot === 'PAGI') return existing[3];
      if (slot === 'SIANG') return existing[4];
      if (slot === 'PULANG') return existing[5];
    });

    if (allFilled) {
      return logAndReturn(
        {
          ok:false,
          message:'⚠️ Semua slot hari ini sudah terisi.',
          code:'ALL_SLOTS_FILLED',
          serverTime:jamFull
        },
        { nip, nama, aksi:'REGULER' }
      );
    }

    const SLOT_MAP_REVERSE = {4:'PAGI',5:'SIANG',6:'PULANG'};
    const slotKey = SLOT_MAP_REVERSE[prevSlot.timeCol];
    const izinApproved = getIzinSlot_(tanggal, nip, slotKey);

    if (izinApproved) {
      return logAndReturn(
        {
          ok:false,
          message:`🚫 Anda sudah memiliki ${izinApproved.jenis} untuk ${prevSlot.jenis}.`,
          code:'IZIN_ALREADY_APPROVED',
          serverTime: jamFull
        },
        { nip, nama, aksi:prevSlot.jenis }
      );
    }

    const result = handleLateSlot_({
      shAbsen, ss, nip, nama, tanggal,
      jamHHmm, jamFull,
      slotObj: prevSlot,
      rowIndex: idx,
      existingRow: existing,
      selfieBase64, selfieType, selfieName,
      CFG, lat, lng, accuracy
    });

    if (result.error) {
      return logAndReturn(
        { ok:false, message:result.msg, code:result.error, serverTime:jamFull },
        { nip, nama, aksi:prevSlot.jenis }
      );
    }

    return logAndReturn(
      {
        ok:true,
        message:`⏰ Dicatat sebagai Telat (${prevSlot.jenis}).`,
        code:'OUT_OF_WINDOW_MARKED_LATE',
        nama,
        role,
        riwayat: result.riwayat,
        serverTime: jamFull
      },
      { nip, nama, aksi:prevSlot.jenis }
    );

  } finally {
    lock.releaseLock();
  }
}

  // === SEBELUM SLOT PERTAMA ===
  const nextEarly = slots.find(s => s.start!=null && jamTotal < s.start);
  if (nextEarly) {
    const startStr = timeStrFromMinutes_(nextEarly.start);
    const endStr   = nextEarly.end ? ('–'+timeStrFromMinutes_(nextEarly.end)) : '';
    return logAndReturn(
      { ok:false, message:`⏳ Belum waktunya ${nextEarly.jenis}. Jam ${startStr}${endStr}.`, code:'OUT_OF_WINDOW_TOO_EARLY', serverTime:jamFull },
      { nip, nama, aksi:'REGULER', lat, lng, accuracy }
    );
  }


  const target = { jenis:'Absen Pulang', timeCol:6, selfieCol:13 };

  // === CEK IZIN SLOT FINAL TARGET ===
const slotKeyFinal = 'PULANG';
const izinApprovedFinal = getIzinSlot_(tanggal, nip, slotKeyFinal);

if (izinApprovedFinal) {
  return logAndReturn(
    {
      ok:false,
      message:`🚫 Anda sudah memiliki ${izinApprovedFinal.jenis} yang disetujui untuk ${target.jenis}.`,
      code:'IZIN_ALREADY_APPROVED',
      serverTime: jamFull
    },
    { nip, nama, aksi:target.jenis }
  );
}

const lock = LockService.getScriptLock();
if (!lock.tryLock(5000)) {
  return logAndReturn({
    ok:false,
    message:'⛔ Sistem sedang sibuk, coba lagi.',
    code:'LOCK_TIMEOUT',
    serverTime: jamFull
  }, { nip, nama });
}

try {

  let idx2 = findRowIndex_(shAbsen, nip, tanggal);

  if (idx2 < 0) {
    shAbsen.appendRow([eff.dateObj,nip,nama,'','','','','','','','','','']);
    clearAllCache_();
    idx2 = shAbsen.getLastRow()-1;
  }

  const existing2 = shAbsen.getRange(idx2+1,1,1,13).getValues()[0];

  const result2 = handleLateSlot_({
    shAbsen,
    ss,
    nip,
    nama,
    tanggal,
    jamHHmm,
    jamFull,
    slotObj: target,
    rowIndex: idx2,
    existingRow: existing2,
    selfieBase64,
    selfieType,
    selfieName,
    CFG,
    lat,
    lng,
    accuracy
  });

  if (result2.error) {
    return logAndReturn(
      { ok:false, message:result2.msg, code:result2.error, serverTime:jamFull },
      { nip, nama, aksi:target.jenis }
    );
  }

  return logAndReturn(
    {
      ok:true,
      message:`⏰ Dicatat sebagai Telat (${target.jenis}).`,
      code:'OUT_OF_WINDOW_MARKED_LATE',
      nama,
      role,
      riwayat: result2.riwayat,
      serverTime: jamFull
    },
    { nip, nama, aksi:target.jenis }
  );

} finally {
  lock.releaseLock();
}
}




function parseRange_(s){
  const arr = String(s||'').split('-').map(t=>t.trim());
  const a = arr[0] || ''; const b = arr[1] || '';
  return { start: toMinutes_(a), end: toMinutes_(b) };
}

const SLOT_MAP = {
  PAGI:   { col: 4, label: 'Absen Masuk' },
  SIANG:  { col: 5, label: 'Absen Siang' },
  PULANG: { col: 6, label: 'Absen Pulang' }
};

/************** HELPERS **************/
function jsonOut(o){ return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function safeNum_(v){ const n=Number(v); return Number.isFinite(n)?n:NaN; }
function toMinutes_(hhmm){
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm||'').trim());
  if(!m) return null;
  const h=Number(m[1]), mi=Number(m[2]);
  return h*60+mi;
}
function timeStrFromMinutes_(mins){
  const h = Math.floor(mins/60), m = mins%60;
  return (h<10?'0':'')+h+':' + (m<10?'0':'')+m;
}
function between_(val,start,end){
  if (start==null || end==null || val==null) return false;

  if (start > end) return false; // ✅ tambahan safety

  return val>=start && val<=end;
}
function inWindow_(val, startHHMM, endHHMM){
  return between_(val, toMinutes_(startHHMM), toMinutes_(endHHMM));
}

function getRole_(row,ROLES){
  const val=(row&&String(row[7]||'').trim().toLowerCase())||ROLES.REGULER;
  if (val===ROLES.PENJAGA_MALAM || val===ROLES.KEBERSIHAN) return val;
  return ROLES.REGULER;
}
function getTanggalEfektifDate_(now,TZ,role,ROLES){
  const d=new Date(now);
  const hour=Number(Utilities.formatDate(d,TZ,'H'));
  if(role===ROLES.PENJAGA_MALAM && hour<8) d.setDate(d.getDate()-1);
  const tanggal=Utilities.formatDate(d,TZ,'dd/MM/yyyy');
  const hariIng=Utilities.formatDate(d,TZ,'EEEE');
  const map={Sunday:'Minggu',Monday:'Senin',Tuesday:'Selasa',Wednesday:'Rabu',Thursday:'Kamis',Friday:'Jumat',Saturday:'Sabtu'};
  return {tanggal, hari:map[hariIng], dateObj:d};
}

function findRowIndex_(sheet, nip, tanggal){
  const map = getAbsensiTodayCached_(tanggal);
  const rec = map[nip];

  if (!rec) return -1;

  return rec.rowIndex - 1;
}

function ambilRiwayatHariIni_(sheet,nip,tanggal,TZ){

  const CFG = getConfigCached_();
  const SLOT_LIST = getSlotList_(CFG);

  const map = getAbsensiTodayCached_(tanggal);
  const rec = map[nip];

  let riwayat = {};
  let found = false;

  // INIT SLOT
  SLOT_LIST.forEach(slot => {
    if (slot === 'PAGI') riwayat['Absen Masuk'] = '-';
    if (slot === 'SIANG') riwayat['Absen Siang'] = '-';
    if (slot === 'PULANG') riwayat['Absen Pulang'] = '-';
  });

  // JIKA ADA DATA
  if (rec) {

    const rowData = rec.data;
    const ket = String(rowData[6] || '');

    const jamMasuk  = renderJamCell_(rowData[3],TZ);
    const jamSiang  = renderJamCell_(rowData[4],TZ);
    const jamPulang = renderJamCell_(rowData[5],TZ);

    if (SLOT_LIST.includes('PAGI')) {
      riwayat['Absen Masuk'] = jamMasuk !== '-' 
        ? (ket.includes('Masuk') ? jamMasuk + ' (Telat)' : jamMasuk) 
        : '-';
    }

    if (SLOT_LIST.includes('SIANG')) {
      riwayat['Absen Siang'] = jamSiang !== '-' 
        ? (ket.includes('Siang') ? jamSiang + ' (Telat)' : jamSiang) 
        : '-';
    }

    if (SLOT_LIST.includes('PULANG')) {
      riwayat['Absen Pulang'] = jamPulang !== '-' 
        ? (ket.includes('Pulang') ? jamPulang + ' (Telat)' : jamPulang) 
        : '-';
    }

    found = true;
  }

  // CEK IZIN (SELALU JALAN)
  SLOT_LIST.forEach(s => {
    const izin = getIzinSlot_(tanggal, nip, s);
    if (izin && SLOT_MAP[s] && riwayat[SLOT_MAP[s].label] === '-') {
      riwayat[SLOT_MAP[s].label] = izin.jenis;
      found = true;
    }
  });

  return { found, riwayat };
}

function renderJamCell_(v,TZ){
  if (!v) return '-';
  if (Object.prototype.toString.call(v)==='[object Date]' && !isNaN(v)) return Utilities.formatDate(v, TZ, 'HH:mm');
  if (typeof v === 'string') { const m=v.match(/^(\d{1,2}:\d{2})(?::\d{2})?$/); return m?m[1]:'-'; }
  return '-';
}

function ambilRiwayatSingle_(ss, sheetName, nip, tanggal) {
  const sh = ss.getSheetByName(sheetName);
  if (!sh) return { found:false, riwayat:{ 'Kehadiran':'-' } };
  const data = sh.getDataRange().getValues();
  const body = data.slice(1);
  const row = body.find(rec => Utilities.formatDate(new Date(rec[0]), TZ, 'dd/MM/yyyy') === tanggal && String(rec[1]) === nip);
  if (!row) return { found:false, riwayat:{ 'Kehadiran':'-' } };
  const jam = (typeof row[3] === 'string') ? row[3] : Utilities.formatDate(new Date(row[0]), TZ, 'HH:mm');
  return { found:true, riwayat:{ 'Kehadiran': jam } };
}

function haversine_(lat1,lon1,lat2,lon2){
  const R=6371e3,toRad=deg=>deg*Math.PI/180;
  const dLat=toRad(lat2-lat1), dLon=toRad(lon2-lon1);
  const a=Math.sin(dLat/2)**2+Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
  return R*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
}

function getNamaHariLibur_(tanggal){
  const map = getLiburCached_();
  return map[tanggal] || '';
}

function isHariLibur_(tanggal){
  const map = getLiburCached_();
  return !!map[tanggal];
}


function isKerjaTambahan_(tanggal){
  const list = getKerjaTambahanCached_();
  return list.includes(tanggal);
}

function sanitizeFileName_(name){
  name=(name||'file.bin').toString();
  name=name.replace(/[\/\\:*?"<>|]+/g,'_').replace(/[^\w.\-() @]+/g,'_');
  if(name.length>120) name=name.slice(0,120);
  if(!name.trim()) name='file.bin';
  return name;
}
function isImageMime_(mime){ return String(mime||'').toLowerCase().startsWith('image/'); }
function tooBig_(base64, maxMB){ if(!base64) return false; const approx=Math.floor((base64.length*3)/4); return approx > maxMB*1024*1024; }

function uploadToDrive_(base64, mime, fileName){
  const raw = Utilities.base64Decode(base64);
  const folder = DriveApp.getFolderById(FOLDER_ID);
  const file = folder.createFile(Utilities.newBlob(raw, mime||'application/octet-stream', fileName));
  try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch(_) {}
  return file.getUrl();
}

function ensureHeader_(sh, headers) {
  const last = sh.getLastRow();
  if (last === 0) {
    sh.appendRow(headers);
    clearAllCache_();
    sh.setFrozenRows(1);
  } else {
    const num = Math.max(headers.length, sh.getLastColumn());
    const first = sh.getRange(1,1,1,num).getValues()[0];
    let same = true;
    for (let i=0;i<headers.length;i++){
      if (String(first[i]||'').toLowerCase() !== String(headers[i]||'').toLowerCase()) { same=false; break; }
    }
    if (!same) {
      sh.insertRows(1);
      sh.getRange(1,1,1,headers.length).setValues([headers]);
      sh.setFrozenRows(1);
    }
  }
}

function sudahApelHariIni_(ss, nip, tanggal){
  const sh = ss.getSheetByName('Absen_Apel');
  if (!sh) return false;
  const data = sh.getDataRange().getValues();
  return data.slice(1).some(rec=>{
    const tgl=Utilities.formatDate(new Date(rec[0]),TZ,'dd/MM/yyyy');
    return tgl===tanggal && String(rec[1])===nip;
  });
}

function getIzinSlot_(tanggal, nip, slot) {
  const map = getIzinCached_();
  const key = `${tanggal}_${nip}_${slot}`;

  const list = map[key];
  if (!list) return null;

  const approved = list.find(x => x.status === 'DISETUJUI');
  if (!approved) return null;

  return {
    jenis: approved.jenis
  };
}



function getIzinSlotAnyStatus_(tanggal, nip, slot) {
  const map = getIzinCached_();
  const key = `${tanggal}_${nip}_${slot}`;

  const list = map[key];
  if (!list) return false;

  return list.some(x => x.status !== 'DITOLAK');
}



/************** DINAS LUAR (OVERRIDE GEO) **************/
function isDinasLuar_(tanggal, nip) {
  const sh = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName('Dinas_Luar');
  if (!sh) return { active:false, keterangan:'' };

  const data = sh.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    const tgl = Utilities.formatDate(new Date(data[i][0]), TZ, 'dd/MM/yyyy');
    if (tgl === tanggal && String(data[i][1]) === nip) {
      return {
        active: true,
        keterangan: String(data[i][3] || '').trim()
      };
    }
  }
  return { active:false, keterangan:'' };
}

function checkRateLimit_(nip){
  const cache = CacheService.getScriptCache();
  const key = 'RL_' + nip;

  const current = Number(cache.get(key) || 0);

  if(current >= 100){
    return false;
  }

  cache.put(key, current + 1, 60); // 60 detik
  return true;
}

function checkNipFailLock_(nip, success){
  const cache = CacheService.getScriptCache();
  const key = 'FAIL_' + nip;

  if(success){
    cache.remove(key);
    return true;
  }

  const count = Number(cache.get(key) || 0) + 1;

  if(count >= 10){
    cache.put(key, count, 60);
    return false;
  }

  cache.put(key, count, 60);
  return true;
}
function getPegawaiCached_(){
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const data = ss.getSheetByName('Pegawai').getDataRange().getValues();

  const map = {};
  data.slice(1).forEach(r => {
    map[String(r[0])] = {
      nama: r[1],
      jadwal: r[6],
      role: r[7]
    };
  });

  return map;
}
function getConfigCached_(){
  return getConfig_();
}
function getIzinCached_(){

  const sh = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName('Izin');
  if (!sh) return {};

  const lastRow = sh.getLastRow();
if (lastRow < 2) return {};

const startRow = Math.max(2, lastRow - 1000);
const numRows = lastRow - startRow + 1;

const data = sh.getRange(startRow, 1, numRows, sh.getLastColumn()).getValues();

  const map = {};

data.forEach(r => {

  const tanggal = Utilities.formatDate(new Date(r[1]), TZ, 'dd/MM/yyyy');
  const nip = String(r[2]);
  const slot = String(r[4]).toUpperCase();
  const status = String(r[8]).toUpperCase();

  const keyMap = `${tanggal}_${nip}_${slot}`;

  if (!map[keyMap]) {
    map[keyMap] = [];
  }

  map[keyMap].push({
    jenis: String(r[5]),
    status: status
  });

});

  return map;
}
function getAbsensiTodayCached_(tanggal){

  const sh = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName('Absensi');
  if (!sh) return {};

  const lastRow = sh.getLastRow();
  if (lastRow < 2) return {};

  const startRow = Math.max(2, lastRow - 1000);
  const numRows = lastRow - startRow + 1;

  const data = sh.getRange(startRow, 1, numRows, sh.getLastColumn()).getValues();

  const map = {};

  data.forEach((r, i) => {

    const tgl = Utilities.formatDate(new Date(r[0]), TZ, 'dd/MM/yyyy');
    if (tgl !== tanggal) return;

    const nip = String(r[1]);

    map[nip] = {
      rowIndex: startRow + i,
      data: r
    };

  });

  return map;
}
function getLiburCached_(){
  const cache = CacheService.getScriptCache();
  const key = 'LIBUR_CACHE';

  const cached = cache.get(key);
  if (cached) return JSON.parse(cached);

  const sh = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName('Libur');
  if (!sh) return {};

  const data = sh.getDataRange().getValues();

  const map = {};

  data.slice(1).forEach(r => {
    const tgl = Utilities.formatDate(new Date(r[0]), TZ, 'dd/MM/yyyy');
    map[tgl] = String(r[1] || '');
  });

  cache.put(key, JSON.stringify(map), 600); // 10 menit
  return map;
}
function getKerjaTambahanCached_(){
  const cache = CacheService.getScriptCache();
  const key = 'KERJA_TAMBAHAN_CACHE';

  const cached = cache.get(key);
  if (cached) return JSON.parse(cached);

  const sh = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName('Kerja_Tambahan');
  if (!sh) return [];

  const data = sh.getDataRange().getValues();

  const list = data.slice(1).map(r =>
    Utilities.formatDate(new Date(r[0]), TZ, 'dd/MM/yyyy')
  );

  cache.put(key, JSON.stringify(list), 600);
  return list;
}
function clearLiburCache(){
  CacheService.getScriptCache().remove('LIBUR_CACHE');
}
function clearKerjaTambahanCache(){
  CacheService.getScriptCache().remove('KERJA_TAMBAHAN_CACHE');
}
function onEdit(e){
  const sheet = e.source.getActiveSheet().getName();

  if (sheet === 'Libur') {
    CacheService.getScriptCache().remove('LIBUR_CACHE');
  }

  if (sheet === 'Kerja_Tambahan') {
    CacheService.getScriptCache().remove('KERJA_TAMBAHAN_CACHE');
  }
}
function clearManualCache(){
  const cache = CacheService.getScriptCache();
  cache.remove('LIBUR_CACHE');
  cache.remove('KERJA_TAMBAHAN_CACHE');
}

function getSlotList_(CFG){
  if (!CFG || typeof CFG.enable_siang === 'undefined') {
    return ['PAGI','PULANG'];
  }

  return CFG.enable_siang === true
    ? ['PAGI','SIANG','PULANG']
    : ['PAGI','PULANG'];
}

function clearAllCache_(){
  const cache = CacheService.getScriptCache();
  cache.removeAll([]);
}