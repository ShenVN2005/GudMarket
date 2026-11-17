// Danh sách 34 đơn vị hành chính cấp tỉnh của Việt Nam
// (Gồm 6 Thành phố trực thuộc Trung ương và 28 Tỉnh)

export const VIETNAM_34_PROVINCES = [
  'Hà Nội',
  'TP. Hồ Chí Minh',
  'Đà Nẵng',
  'Hải Phòng',
  'Cần Thơ',
  'Huế',
  'An Giang',
  'Bắc Ninh',
  'Cà Mau',
  'Cao Bằng',
  'Đắk Lắk',
  'Điện Biên',
  'Đồng Nai',
  'Đồng Tháp',
  'Gia Lai',
  'Hà Tĩnh',
  'Hưng Yên',
  'Khánh Hòa',
  'Lai Châu',
  'Lâm Đồng',
  'Lạng Sơn',
  'Lào Cai',
  'Nghệ An',
  'Ninh Bình',
  'Phú Thọ',
  'Quảng Ngãi',
  'Quảng Ninh',
  'Quảng Trị',
  'Sơn La',
  'Tây Ninh',
  'Thái Nguyên',
  'Thanh Hóa',
  'Tuyên Quang',
  'Vĩnh Long',
] as const;

export type VietnamProvince = (typeof VIETNAM_34_PROVINCES)[number];

export function removeVietnameseTones(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export function filterProvinces(query: string): string[] {
  const normalizedQuery = removeVietnameseTones(query);
  if (!normalizedQuery) return [...VIETNAM_34_PROVINCES];

  return VIETNAM_34_PROVINCES.filter((prov) => {
    const normalizedProv = removeVietnameseTones(prov);
    if (normalizedProv.includes(normalizedQuery)) return true;

    // Common abbreviations / aliases
    if ((normalizedQuery === 'hcm' || normalizedQuery === 'tphcm' || normalizedQuery === 'saigon') && prov === 'TP. Hồ Chí Minh') return true;
    if ((normalizedQuery === 'hn' || normalizedQuery === 'hanoi') && prov === 'Hà Nội') return true;
    if ((normalizedQuery === 'dn' || normalizedQuery === 'danang') && prov === 'Đà Nẵng') return true;
    if ((normalizedQuery === 'hp' || normalizedQuery === 'haiphong') && prov === 'Hải Phòng') return true;
    if ((normalizedQuery === 'ct' || normalizedQuery === 'cantho') && prov === 'Cần Thơ') return true;

    return false;
  });
}

