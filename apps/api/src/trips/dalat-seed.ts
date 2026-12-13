import { SpotCategory } from '@travel-planner/shared';

export interface SeedSpot {
  name: string;
  lat: number;
  lng: number;
  category: SpotCategory;
  notes: string;
}

export interface SeedCluster {
  key: string;
  name: string;
}

/** Real Da Lat base point (central hotel, next to Ho Xuan Huong lake). */
export const DALAT_BASE_NAME = 'Khách sạn: Chợ Đà Lạt';
export const DALAT_BASE = { lat: 11.9404, lng: 108.4419 } as const;

/** Cluster keys must match the deterministic auto-cluster keys (`cluster-N`). */
export const DALAT_CLUSTERS: readonly SeedCluster[] = [
  { key: 'cluster-1', name: 'Trung tâm' },
  { key: 'cluster-2', name: 'Trại Mát' },
  { key: 'cluster-3', name: 'Hồ Tuyền Lâm' },
];

export const DALAT_SPOTS: readonly SeedSpot[] = [
  {
    name: 'Chợ Đà Lạt',
    lat: 11.9428,
    lng: 108.4374,
    category: SpotCategory.SHOPPING,
    notes: 'Chợ trung tâm, mua đặc sản và ăn sáng.',
  },
  {
    name: 'Hồ Xuân Hương',
    lat: 11.9395,
    lng: 108.4451,
    category: SpotCategory.NATURE,
    notes: 'Đi bộ quanh hồ, ngắm hoàng hôn.',
  },
  {
    name: 'Nhà thờ Con Gà',
    lat: 11.9362,
    lng: 108.4326,
    category: SpotCategory.LANDMARK,
    notes: 'Nhà thờ Domaine de Marie, kiến trúc Pháp.',
  },
  {
    name: 'Chùa Linh Phước',
    lat: 11.9789,
    lng: 108.4989,
    category: SpotCategory.LANDMARK,
    notes: 'Chùa Ve Chai với tháp chuông khảm sành.',
  },
  {
    name: 'Ga Trại Mát',
    lat: 11.9805,
    lng: 108.494,
    category: SpotCategory.LANDMARK,
    notes: 'Ga cổ cuối tuyến đường sắt Đà Lạt - Trại Mát.',
  },
  {
    name: 'Thiền viện Trúc Lâm',
    lat: 11.9006,
    lng: 108.4302,
    category: SpotCategory.LANDMARK,
    notes: 'Thiền viện trên đồi Phượng Hoàng, view hồ Tuyền Lâm.',
  },
  {
    name: 'Hồ Tuyền Lâm',
    lat: 11.8944,
    lng: 108.4275,
    category: SpotCategory.NATURE,
    notes: 'Hồ lớn phía nam thành phố, thuê thuyền đạp vịt.',
  },
  {
    name: 'Thác Datanla',
    lat: 11.9047,
    lng: 108.4435,
    category: SpotCategory.NATURE,
    notes: 'Thác nước, máng trượt và các trò chơi mạo hiểm.',
  },
];
