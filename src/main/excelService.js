const XLSX = require('xlsx');
const fs = require('fs');

const RELATIONS = ['户主', '配偶', '儿子', '女儿', '父亲', '母亲', '岳父', '岳母', '其他'];

const EXCEL_HEADERS = [
  '户号',
  '所属区域',
  '户主姓名',
  '是否安装监控',
  '房屋标签',
  '成员姓名',
  '与户主关系',
  '身份证号',
  '成员标签',
  '车辆类型',
  '车牌号',
  '专业技能',
  '简介',
  'X坐标(%)',
  'Y坐标(%)',
];

function splitTags(val) {
  return String(val || '')
    .split(/[,，、;；\s]+/)
    .map(s => s.trim())
    .filter(s => Boolean(s) && s !== '—' && s !== '-');
}

function splitSkills(val) {
  return Array.from(new Set(
    String(val || '')
      .split(/[,，、;；]+/)
      .map(s => s.trim())
      .filter(s => Boolean(s) && s !== '—' && s !== '-')
  ));
}

function parseBoolFlag(val) {
  if (typeof val === 'boolean') return val;
  const s = String(val ?? '').trim().toLowerCase();
  if (!s) return false;
  return ['是', '已安装', '已装', '有', 'true', '1', 'yes', 'y'].includes(s);
}

/**
 * 生成标准 Excel 导入模板 Buffer（含示例数据与填写说明）
 */
function buildTemplateBuffer(townName = '帕里镇') {
  const wb = XLSX.utils.book_new();

  const sampleRows = [
    EXCEL_HEADERS,
    ['PZ-001', '华彩区', '扎西顿珠', '是', '党员,护边员', '扎西顿珠', '户主', '542300197805120016', '党员,护边员', '皮卡车', '藏D·88210', '汽车维修,电工', '熟悉边境巡护路线，擅长车辆检修', 42.5, 38.2],
    ['PZ-001', '华彩区', '扎西顿珠', '是', '党员,护边员', '卓玛拉姆', '配偶', '542300198009180024', '护边员', '', '', '藏医护理', '', 42.5, 38.2],
    ['PZ-002', '华康区', '次仁多吉', '否', '退役军人,重点走访', '次仁多吉', '户主', '542300198503110035', '退役军人', '摩托车', '藏D·51092', '应急救援,驾驶', '退役军人，积极参与社区志愿服务', 55.0, 48.0],
  ];

  const wsData = XLSX.utils.aoa_to_sheet(sampleRows);
  wsData['!cols'] = [
    { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 20 },
    { wch: 12 }, { wch: 12 }, { wch: 22 }, { wch: 18 },
    { wch: 14 }, { wch: 14 }, { wch: 20 }, { wch: 30 },
    { wch: 12 }, { wch: 12 },
  ];
  XLSX.utils.book_append_sheet(wb, wsData, '居民房屋导入模板');

  const guideRows = [
    ['字段名', '是否必填', '填写说明'],
    ['户号', '必填', '同一户家庭成员填写相同户号（如 PZ-001），系统自动按户号合并为一户'],
    ['所属区域', '必填', '例如：华彩区、华康区、华冠区、华泰区，可自由输入新区域'],
    ['户主姓名', '必填', '该房屋户主姓名'],
    ['是否安装监控', '选填', '填写“是”或“否”（也兼容：已安装/未安装/有/无，留空默认否）'],
    ['房屋标签', '选填', '多个标签用英文逗号或中文逗号分隔，如：党员,护边员'],
    ['成员姓名', '必填', '家庭成员姓名（含户主本人）'],
    ['与户主关系', '选填', `建议填写：${RELATIONS.join(' / ')}（留空默认"其他"）`],
    ['身份证号', '选填', '建议设为文本格式输入，避免被 Excel 转为科学计数法'],
    ['成员标签', '选填', '支持多个标签，用逗号分隔，如：党员,重点走访'],
    ['车辆类型', '选填', '例如：皮卡车、越野车、摩托车、农用车等'],
    ['车牌号', '选填', '例如：藏D·88210（导入时自动转为大写）'],
    ['专业技能', '选填', '支持多项技能，用逗号或顿号分隔，如：电工,汽车维修'],
    ['简介', '选填', '个人补充说明或特长经历'],
    ['X坐标(%) / Y坐标(%)', '选填', '范围 0~100；留空时系统自动分配初始点位，后续可在地图重新标定'],
    ['当前地区', '参考', townName],
  ];
  const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 20 }, { wch: 10 }, { wch: 64 }];
  XLSX.utils.book_append_sheet(wb, wsGuide, '填写说明');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

/**
 * 将全部房屋与居民导出为 Excel Buffer（含明细表 + 房屋汇总表）
 */
function buildExportBuffer(households = [], townName = '帕里镇') {
  const wb = XLSX.utils.book_new();

  const detailRows = [EXCEL_HEADERS];
  const summaryRows = [['户号', '所属区域', '户主姓名', '是否安装监控', '家庭人数', '房屋标签', 'X坐标(%)', 'Y坐标(%)', '照片数量']];

  for (const h of households) {
    const houseTags = Array.isArray(h.tags) ? h.tags.join(',') : '';
    const hasCameraText = h.hasCamera ? '是' : '否';
    const photosCount = Array.isArray(h.photos) ? h.photos.length : (h.photoUrl ? 1 : 0);
    const members = Array.isArray(h.members) && h.members.length > 0
      ? h.members
      : [{ name: h.owner || '', relation: '户主', idCard: '', tags: [] }];

    summaryRows.push([
      h.id || '',
      h.group || '',
      h.owner || '',
      hasCameraText,
      members.length,
      houseTags,
      Number(h.x ?? 50),
      Number(h.y ?? 50),
      photosCount,
    ]);

    for (const m of members) {
      const mTags = Array.isArray(m.tags)
        ? m.tags.join(',')
        : (m.tag && m.tag !== '普通' ? m.tag : '');
      const mSkills = Array.isArray(m.skills) ? m.skills.join(',') : String(m.skills || '');
      detailRows.push([
        h.id || '',
        h.group || '',
        h.owner || '',
        hasCameraText,
        houseTags,
        m.name || '',
        m.relation || '其他',
        String(m.idCard || ''),
        mTags,
        String(m.vehicleType || ''),
        String(m.plateNumber || ''),
        mSkills,
        String(m.bio || ''),
        Number(h.x ?? 50),
        Number(h.y ?? 50),
      ]);
    }
  }

  const wsDetail = XLSX.utils.aoa_to_sheet(detailRows);
  wsDetail['!cols'] = [
    { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 20 },
    { wch: 12 }, { wch: 12 }, { wch: 22 }, { wch: 18 },
    { wch: 14 }, { wch: 14 }, { wch: 20 }, { wch: 30 },
    { wch: 12 }, { wch: 12 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDetail, `${townName}_居民房屋明细`.slice(0, 31));

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [
    { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 10 },
    { wch: 24 }, { wch: 12 }, { wch: 12 }, { wch: 10 },
  ];
  XLSX.utils.book_append_sheet(wb, wsSummary, '房屋汇总');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

/**
 * 解析 Excel 文件为 households 数组与发现的新标签集合
 */
function parseExcelFile(filePath, existingHouseholds = []) {
  const buf = fs.readFileSync(filePath);
  return parseExcelBuffer(buf, existingHouseholds);
}

function normalizeRowKeys(row) {
  const out = {};
  if (!row || typeof row !== 'object') return out;
  for (const [k, v] of Object.entries(row)) {
    const key = String(k || '').trim();
    if (key) out[key] = v;
  }
  return out;
}

function extractHouseIdAndCamera(rawVal) {
  const text = String(rawVal ?? '').trim();
  if (!text) return { id: '', inferredCamera: undefined };
  let inferredCamera;
  if (/[（(]\s*(?:已装监控|已安装监控|已安装|有监控)\s*[）)]/.test(text)) {
    inferredCamera = true;
  } else if (/[（(]\s*(?:未装监控|未安装监控|未安装|无监控)\s*[）)]/.test(text)) {
    inferredCamera = false;
  }
  const cleanId = text
    .replace(/\s*[（(]\s*(?:已装监控|已安装监控|未装监控|未安装监控|已安装|未安装|有监控|无监控)\s*[）)]\s*/g, '')
    .trim();
  return { id: cleanId, inferredCamera };
}

function parseCombinedVehicle(rawVal) {
  const text = String(rawVal ?? '').trim();
  if (!text || text === '—' || text === '-') return { vehicleType: '', plateNumber: '' };
  // 兼容花名册导出格式：如 "皮卡车（藏D·88210）" 或 "皮卡车(藏D·88210)"
  const parenMatch = text.match(/^([^（(]+?)\s*[（(]\s*([^）)]+?)\s*[）)]$/);
  if (parenMatch) {
    return { vehicleType: parenMatch[1].trim(), plateNumber: parenMatch[2].trim().toUpperCase() };
  }
  // 兼容 "皮卡车 · 藏D·88210" / "皮卡车 | 藏D·88210" / "皮卡车 / 藏D·88210"，保留车牌内部的“·”
  const sepMatch = text.match(/^(.+?)(?:\s+[·•]\s+|\s*[|/]\s*)(.+)$/);
  if (sepMatch) {
    return { vehicleType: sepMatch[1].trim(), plateNumber: sepMatch[2].trim().toUpperCase() };
  }
  return { vehicleType: text, plateNumber: '' };
}

function parseExcelBuffer(buf, existingHouseholds = []) {
  const wb = XLSX.read(buf, { type: 'buffer', raw: false });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    throw new Error('Excel 文件中没有可用的工作表');
  }
  const sheet = wb.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
  if (!rawRows.length) {
    throw new Error('Excel 工作表为空，未读取到数据行');
  }

  const existingById = new Map();
  const existingByOwnerGroup = new Map();
  const existingOwnerCount = new Map();
  const existingByOwnerUnique = new Map();
  const existingByIdCard = new Map();

  for (const h of existingHouseholds || []) {
    if (!h || !h.id) continue;
    const hid = String(h.id).trim();
    existingById.set(hid, h);
    const hOwner = String(h.owner || '').trim();
    const hGroup = String(h.group || '').trim();
    if (hOwner) {
      if (hGroup && !existingByOwnerGroup.has(`${hOwner}@@${hGroup}`)) {
        existingByOwnerGroup.set(`${hOwner}@@${hGroup}`, hid);
      }
      existingOwnerCount.set(hOwner, (existingOwnerCount.get(hOwner) || 0) + 1);
      existingByOwnerUnique.set(hOwner, hid);
    }
    for (const m of Array.isArray(h.members) ? h.members : []) {
      const card = String(m && m.idCard ? m.idCard : '').trim().toUpperCase();
      if (card && !existingByIdCard.has(card)) {
        existingByIdCard.set(card, hid);
      }
    }
  }
  for (const [ownerName, count] of existingOwnerCount.entries()) {
    if (count > 1) existingByOwnerUnique.delete(ownerName);
  }

  const mapById = new Map();
  const autoIdByOwnerGroup = new Map();
  const discoveredTags = new Set();
  let autoIndex = 0;

  const nextUniqueAutoId = () => {
    while (true) {
      const candidate = `H-${String(++autoIndex).padStart(3, '0')}`;
      if (!existingById.has(candidate) && !mapById.has(candidate)) return candidate;
    }
  };

  for (const rawRow of rawRows) {
    const row = normalizeRowKeys(rawRow);
    const rawIdField = row['户号'] || row['房屋编号'] || row['所属房屋'] || '';
    const { id, inferredCamera } = extractHouseIdAndCamera(rawIdField);
    const owner = String(row['户主姓名'] || row['户主'] || '').trim();
    const memberName = String(row['成员姓名'] || row['姓名'] || owner).trim();
    if (!id && !owner && !memberName) continue;

    const groupRaw = String(row['所属区域'] || row['区域'] || row['所属组别'] || row['组别'] || '').trim();
    const group = (groupRaw && groupRaw !== '—' && groupRaw !== '-') ? groupRaw : '华彩区';
    const idCard = String(row['身份证号'] || row['身份证'] || '').trim();

    let houseId = id;
    if (!houseId) {
      // 缺少户号时优先按身份证号、户主+区域或唯一户主姓名复用已有户号，避免重复生成新编号
      const cardKey = idCard.toUpperCase();
      const ownerKey = owner || memberName;
      const ogKey = ownerKey ? `${ownerKey}@@${group}` : '';
      if (cardKey && existingByIdCard.has(cardKey)) {
        houseId = existingByIdCard.get(cardKey);
      } else if (ogKey && existingByOwnerGroup.has(ogKey)) {
        houseId = existingByOwnerGroup.get(ogKey);
      } else if (ownerKey && existingByOwnerUnique.has(ownerKey)) {
        houseId = existingByOwnerUnique.get(ownerKey);
      } else if (ogKey && autoIdByOwnerGroup.has(ogKey)) {
        houseId = autoIdByOwnerGroup.get(ogKey);
      } else {
        houseId = nextUniqueAutoId();
        if (ogKey) autoIdByOwnerGroup.set(ogKey, houseId);
      }
    }

    const hasCameraRaw = row['是否安装监控'] ?? row['安装监控'] ?? row['监控'];
    const hasCameraVal = hasCameraRaw !== undefined && String(hasCameraRaw).trim() !== ''
      ? parseBoolFlag(hasCameraRaw)
      : inferredCamera;
    const houseTags = splitTags(row['房屋标签']);
    const memberTags = splitTags(row['成员标签'] || row['标签']);
    houseTags.forEach(t => discoveredTags.add(t));
    memberTags.forEach(t => discoveredTags.add(t));

    const rawX = parseFloat(row['X坐标(%)'] ?? row['X坐标']);
    const rawY = parseFloat(row['Y坐标(%)'] ?? row['Y坐标']);

    let house = mapById.get(houseId);
    if (!house) {
      const prev = existingById.get(houseId);
      const x = Number.isFinite(rawX) && rawX >= 0 && rawX <= 100
        ? Number(rawX.toFixed(2))
        : (prev ? prev.x : Number((32 + ((mapById.size * 11) % 40)).toFixed(2)));
      const y = Number.isFinite(rawY) && rawY >= 0 && rawY <= 100
        ? Number(rawY.toFixed(2))
        : (prev ? prev.y : Number((26 + ((mapById.size * 13) % 48)).toFixed(2)));

      house = {
        id: houseId,
        owner: owner || memberName || '未命名户主',
        group,
        hasCamera: hasCameraVal !== undefined ? hasCameraVal : Boolean(prev && prev.hasCamera),
        photos: prev && Array.isArray(prev.photos) ? prev.photos : (prev && prev.photoUrl ? [prev.photoUrl] : []),
        photoUrl: prev ? (prev.photoUrl || null) : null,
        x,
        y,
        tags: [...houseTags],
        members: [],
      };
      mapById.set(houseId, house);
    } else {
      if (hasCameraVal === true) house.hasCamera = true;
      for (const t of houseTags) {
        if (!house.tags.includes(t)) house.tags.push(t);
      }
    }

    if (memberName) {
      let relation = String(row['与户主关系'] || row['关系'] || (memberName === house.owner ? '户主' : '其他')).trim() || '其他';
      if (relation === '本人') relation = '户主';
      if (relation === '户主' && house.members.some(m => m.relation === '户主')) {
        relation = '其他';
      }
      let vehicleType = String(row['车辆类型'] || '').trim();
      let plateNumber = String(row['车牌号'] || '').trim().toUpperCase();
      if (!vehicleType && !plateNumber && row['车辆']) {
        const parsedVeh = parseCombinedVehicle(row['车辆']);
        vehicleType = parsedVeh.vehicleType;
        plateNumber = parsedVeh.plateNumber;
      }
      const skills = splitSkills(row['专业技能'] || row['技能']);
      const rawBio = String(row['简介'] || row['个人简介'] || '').trim();
      const bio = (rawBio === '—' || rawBio === '-') ? '' : rawBio;
      house.members.push({
        name: memberName,
        relation,
        idCard,
        tags: memberTags,
        tag: memberTags[0] || '',
        vehicleType,
        plateNumber,
        skills,
        bio,
      });
    }
  }

  const households = Array.from(mapById.values()).map(h => {
    const headMember = h.members.find(m => m.relation === '户主');
    if (headMember && headMember.name) {
      h.owner = headMember.name;
    }
    if (!h.tags.length) {
      h.tags = Array.from(new Set(h.members.flatMap(m => m.tags || []).filter(Boolean)));
    }
    return h;
  });
  if (!households.length) {
    throw new Error('未识别到有效数据，请确认表头与模板一致（户号、所属区域、户主姓名、成员姓名等）');
  }

  const totalMembers = households.reduce((acc, h) => acc + h.members.length, 0);
  return {
    households,
    discoveredTags: Array.from(discoveredTags),
    totalHouseholds: households.length,
    totalMembers,
  };
}

/**
 * 增量合并导入的房屋数据：
 * - 同户号：原地更新档案（保留已有照片等未随 Excel 导出的本地数据）
 * - 新户号：追加到现有列表末尾
 * - 未在本次 Excel 中出现的原有房屋：完整保留
 */
function mergeHouseholdsIncremental(existingHouseholds = [], importedHouseholds = []) {
  const result = Array.isArray(existingHouseholds) ? existingHouseholds.map(h => ({ ...h })) : [];
  const indexById = new Map();
  result.forEach((h, idx) => {
    if (h && h.id !== undefined) indexById.set(String(h.id), idx);
  });

  let addedCount = 0;
  let updatedCount = 0;

  for (const incoming of importedHouseholds || []) {
    if (!incoming || !incoming.id) continue;
    const key = String(incoming.id);
    if (indexById.has(key)) {
      const idx = indexById.get(key);
      const prev = result[idx];
      const photos = Array.isArray(incoming.photos) && incoming.photos.length > 0
        ? incoming.photos
        : (Array.isArray(prev.photos) ? prev.photos : (prev.photoUrl ? [prev.photoUrl] : []));
      result[idx] = {
        ...prev,
        ...incoming,
        photos,
        photoUrl: incoming.photoUrl || prev.photoUrl || (photos[0] || null),
      };
      updatedCount++;
    } else {
      indexById.set(key, result.length);
      result.push(incoming);
      addedCount++;
    }
  }

  return { households: result, addedCount, updatedCount };
}

/**
 * 将花名册当前筛选结果导出为 Excel Buffer（所有字段严格单列，便于二次筛选与无损再导入）
 */
function buildResidentsExportBuffer(rows = [], townName = '帕里镇') {
  const wb = XLSX.utils.book_new();
  const headers = [
    '序号',
    '所属区域',
    '户号',
    '是否安装监控',
    '户主姓名',
    '与户主关系',
    '成员姓名',
    '身份证号',
    '成员标签',
    '车辆类型',
    '车牌号',
    '专业技能',
    '简介',
  ];
  const sheetRows = [headers];

  rows.forEach((r, idx) => {
    const parsedHouse = r.houseId
      ? { id: String(r.houseId).trim(), inferredCamera: undefined }
      : extractHouseIdAndCamera(r.houseDisplay || '');
    const hasCamera = typeof r.hasCamera === 'boolean'
      ? r.hasCamera
      : Boolean(parsedHouse.inferredCamera);

    let vehicleType = String(r.vehicleType || '').trim();
    let plateNumber = String(r.plateNumber || '').trim().toUpperCase();
    if (!vehicleType && !plateNumber && r.vehicleDisplay) {
      const parsedVeh = parseCombinedVehicle(r.vehicleDisplay);
      vehicleType = parsedVeh.vehicleType;
      plateNumber = parsedVeh.plateNumber;
    }

    const groupVal = String(r.group || '').trim();
    const tagsVal = Array.isArray(r.tags) ? r.tags.join(',') : String(r.tagsDisplay || '');
    const skillsVal = Array.isArray(r.skills) ? r.skills.join(',') : String(r.skillsDisplay || '');

    sheetRows.push([
      idx + 1,
      groupVal === '—' ? '' : groupVal,
      parsedHouse.id,
      hasCamera ? '是' : '否',
      String(r.owner || ''),
      String(r.relation || ''),
      String(r.name || ''),
      String(r.idCard || ''),
      tagsVal,
      vehicleType,
      plateNumber,
      skillsVal,
      String(r.bio || ''),
    ]);
  });

  const ws = XLSX.utils.aoa_to_sheet(sheetRows);
  ws['!cols'] = [
    { wch: 8 },
    { wch: 14 },
    { wch: 12 },
    { wch: 14 },
    { wch: 14 },
    { wch: 12 },
    { wch: 14 },
    { wch: 22 },
    { wch: 20 },
    { wch: 14 },
    { wch: 16 },
    { wch: 24 },
    { wch: 36 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, `${String(townName || '居民').slice(0, 20)}花名册`);
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

module.exports = {
  RELATIONS,
  EXCEL_HEADERS,
  buildTemplateBuffer,
  buildExportBuffer,
  buildResidentsExportBuffer,
  parseExcelFile,
  parseExcelBuffer,
  mergeHouseholdsIncremental,
};
