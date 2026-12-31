import { EventServiceCatalogCategory, EventServiceCatalogKind } from '@prisma/client';

export interface ServiceSpecDefault {
  readonly label: string;
  readonly value: string;
}

export interface EventServiceBlueprint {
  readonly id: string;
  readonly code: string;
  readonly source: 'CURATED_PROPOSAL';
  readonly name: string;
  readonly category: EventServiceCatalogCategory;
  readonly serviceKind: EventServiceCatalogKind;
  readonly description: string;
  readonly defaultUnit: string;
  readonly counterType: string | null;
  readonly preparationMethod: string | null;
  readonly equipmentSummary: string | null;
  readonly staffingSummary: string | null;
  readonly dimensions: string | null;
  readonly materials: string | null;
  readonly defaultSpecifications: readonly ServiceSpecDefault[];
  readonly defaultInclusions: readonly string[];
  readonly defaultExclusions: readonly string[];
  readonly linkedFoodItemIds: readonly string[];
  readonly recommendedFoodCategories?: readonly string[];
  readonly isProposalOnly: true;
  readonly isActive: true;
}

export const EVENT_SERVICE_CATEGORY_META: Record<
  EventServiceCatalogCategory,
  { readonly label: string; readonly description: string; readonly sortOrder: number }
> = {
  STAGE_AND_BACKDROP: {
    label: 'Stage & Backdrop',
    description: 'Wedding stages, mandapams, backdrops, and main focal installations.',
    sortOrder: 1,
  },
  DECORATION_AND_FLORAL: {
    label: 'Decoration & Floral Arrangements',
    description: 'Entrance arches, aisle walkways, ceremonial garlands, bouquets, and draping.',
    sortOrder: 2,
  },
  LIGHTING_AND_SOUND: {
    label: 'Lighting & Sound',
    description: 'PA audio, microphones, Edison warm canopies, stage focus lights, and generator backup.',
    sortOrder: 3,
  },
  INFRASTRUCTURE_AND_VENUE: {
    label: 'Infrastructure, Furniture & Venue Setup',
    description: 'Buffet counters, chafing setups, dining tables, seating, linen, canopies, and crockery.',
    sortOrder: 4,
  },
  LIVE_FOOD_COUNTER: {
    label: 'Live Food Counters & Experiences',
    description: 'Configurable live preparation counters and traditional Thattukada setups paired with canonical dishes.',
    sortOrder: 5,
  },
  CUSTOM_SERVICE: {
    label: 'Other Administrator-Defined Services',
    description: 'Custom hospitality, coordination, photography, logistics, or bespoke event services.',
    sortOrder: 6,
  },
};

/**
 * Curated reusable service & experience blueprints.
 * Strictly pricing-free (no basePrice or mandatory rate) and clearly marked `isProposalOnly: true`
 * until confirmed or customized by an administrator.
 */
export const CURATED_EVENT_SERVICE_BLUEPRINTS: readonly EventServiceBlueprint[] = [
  {
    id: 'proposal-stage-floral-backdrop',
    code: 'proposal-stage-floral-backdrop',
    source: 'CURATED_PROPOSAL',
    name: 'Wedding Stage & Fresh Floral Backdrop',
    category: EventServiceCatalogCategory.STAGE_AND_BACKDROP,
    serviceKind: EventServiceCatalogKind.EVENT_SERVICE,
    description: 'Custom floral wedding stage backdrop with couple sofa seating and platform carpet.',
    defaultUnit: 'setup',
    counterType: null,
    preparationMethod: null,
    equipmentSummary: 'Stage truss/frame, couple sofa, platform riser, fresh floral oasis stands',
    staffingSummary: 'Setup & dismantle decor crew',
    dimensions: '24 ft x 12 ft backdrop span (configurable)',
    materials: 'Structural timber/truss frame, fresh seasonal florals, satin drapery, carpet',
    defaultSpecifications: [
      { label: 'Dimensions', value: '24 ft width x 12 ft height (adjustable)' },
      { label: 'Materials', value: 'Timber/metal truss, fresh flowers, fabric drape' },
    ],
    defaultInclusions: ['Stage frame assembly, couple sofa, carpet finish, post-event dismantling'],
    defaultExclusions: ['Hall electricity connection and extended late-night standby charges if applicable'],
    linkedFoodItemIds: [],
    isProposalOnly: true,
    isActive: true,
  },
  {
    id: 'proposal-royal-mandapam',
    code: 'proposal-royal-mandapam',
    source: 'CURATED_PROPOSAL',
    name: 'Traditional Kerala Mandapam Setup',
    category: EventServiceCatalogCategory.STAGE_AND_BACKDROP,
    serviceKind: EventServiceCatalogKind.EVENT_SERVICE,
    description: 'Traditional ceremonial wedding mandapam with four-pillar floral canopy and brass nilavilakku base.',
    defaultUnit: 'setup',
    counterType: null,
    preparationMethod: null,
    equipmentSummary: 'Four-pillar mandapam structure, brass lamps, ceremonial carpet',
    staffingSummary: 'Ceremonial decor crew',
    dimensions: '12 ft x 12 ft mandapam pavilion',
    materials: 'Carved pillars, fresh jasmine & marigold garlands, brass decor elements',
    defaultSpecifications: [
      { label: 'Dimensions', value: '12 ft x 12 ft pavilion' },
      { label: 'Materials', value: 'Four-pillar mandapam frame with fresh jasmine & marigold florals' },
    ],
    defaultInclusions: ['Mandapam structure setup, floral pillar dressing, dismantling'],
    defaultExclusions: ['Priests, ritual kits, or pooja consumables unless selected separately'],
    linkedFoodItemIds: [],
    isProposalOnly: true,
    isActive: true,
  },
  {
    id: 'proposal-welcome-entrance-arch',
    code: 'proposal-welcome-entrance-arch',
    source: 'CURATED_PROPOSAL',
    name: 'Entrance Floral Arch & Welcome Frame',
    category: EventServiceCatalogCategory.DECORATION_AND_FLORAL,
    serviceKind: EventServiceCatalogKind.EVENT_SERVICE,
    description: 'Architectural welcome entrance arch dressed with fresh florals and customizable couple plaque.',
    defaultUnit: 'setup',
    counterType: null,
    preparationMethod: null,
    equipmentSummary: 'Arch frame, welcome board easel, uplighting fixtures',
    staffingSummary: 'Decor installation crew',
    dimensions: '12 ft span x 10 ft clearance',
    materials: 'Powder-coated frame, fresh seasonal florals, acrylic/wood welcome plaque',
    defaultSpecifications: [
      { label: 'Dimensions', value: '12 ft arch span x 10 ft height' },
      { label: 'Materials', value: 'Fresh floral clusters and custom welcome plaque' },
    ],
    defaultInclusions: ['Arch erection, fresh floral styling, welcome signage frame'],
    defaultExclusions: ['Custom neon signage unless explicitly added'],
    linkedFoodItemIds: [],
    isProposalOnly: true,
    isActive: true,
  },
  {
    id: 'proposal-pathway-floral-decor',
    code: 'proposal-pathway-floral-decor',
    source: 'CURATED_PROPOSAL',
    name: 'Walkway Floral Pillars & Aisle Carpet',
    category: EventServiceCatalogCategory.DECORATION_AND_FLORAL,
    serviceKind: EventServiceCatalogKind.EVENT_SERVICE,
    description: 'Symmetrical aisle pillars with fresh floral arrangements, warm pillar lamps, and red/ivory walkway carpet.',
    defaultUnit: 'setup',
    counterType: null,
    preparationMethod: null,
    equipmentSummary: '6–8 aisle pillars, walkway carpet runner, pillar accent lights',
    staffingSummary: 'Decor crew',
    dimensions: '40 ft aisle length (configurable)',
    materials: 'Acrylic/wooden pillars, fresh flowers, aisle carpet',
    defaultSpecifications: [
      { label: 'Length', value: 'Up to 40 ft aisle coverage' },
    ],
    defaultInclusions: ['Pillar placement, floral vases, aisle carpet laying'],
    defaultExclusions: ['Outdoor waterproof sub-flooring on wet ground'],
    linkedFoodItemIds: [],
    isProposalOnly: true,
    isActive: true,
  },
  {
    id: 'proposal-pa-sound-system',
    code: 'proposal-pa-sound-system',
    source: 'CURATED_PROPOSAL',
    name: 'PA Sound System & Wireless Microphones',
    category: EventServiceCatalogCategory.LIGHTING_AND_SOUND,
    serviceKind: EventServiceCatalogKind.EVENT_SERVICE,
    description: 'Clear public-address sound system with stereo speakers, mixer console, and dual wireless microphones.',
    defaultUnit: 'setup',
    counterType: null,
    preparationMethod: null,
    equipmentSummary: '2–4 active PA tops, audio mixer, 2 wireless handheld microphones, cabling',
    staffingSummary: '1 sound operator during event',
    dimensions: 'Standard convention hall / dining hall coverage',
    materials: 'Active PA speaker stacks, digital mixer, UHF wireless mics',
    defaultSpecifications: [
      { label: 'Equipment', value: 'PA speakers, mixer, 2 cordless microphones' },
      { label: 'Crew', value: '1 dedicated audio technician' },
    ],
    defaultInclusions: ['Setup, sound check, background music playback, 2 cordless mics'],
    defaultExclusions: ['Live orchestra/band multi-channel backline and sub-bass DJ rigs'],
    linkedFoodItemIds: [],
    isProposalOnly: true,
    isActive: true,
  },
  {
    id: 'proposal-stage-ambient-lighting',
    code: 'proposal-stage-ambient-lighting',
    source: 'CURATED_PROPOSAL',
    name: 'Edison Warm Canopy & Stage Focus Lighting',
    category: EventServiceCatalogCategory.LIGHTING_AND_SOUND,
    serviceKind: EventServiceCatalogKind.EVENT_SERVICE,
    description: 'Warm tungsten Edison bulb ceiling canopy paired with photographic LED par & stage wash lights.',
    defaultUnit: 'setup',
    counterType: null,
    preparationMethod: null,
    equipmentSummary: 'Warm LED par cans, warm Edison festoon strings, DMX dimmer control',
    staffingSummary: 'Lighting technician',
    dimensions: 'Hall/stage coverage per floor plan',
    materials: 'Weather-safe Edison festoon bulbs, warm white LED wash fixtures',
    defaultSpecifications: [
      { label: 'Lighting Spec', value: 'Warm Edison festoon strings + stage LED focus pars' },
    ],
    defaultInclusions: ['Rigging, cabling, power distribution board from main supply, dismantling'],
    defaultExclusions: ['Diesel generator fuel/rental unless added separately'],
    linkedFoodItemIds: [],
    isProposalOnly: true,
    isActive: true,
  },
  {
    id: 'proposal-silent-generator',
    code: 'proposal-silent-generator',
    source: 'CURATED_PROPOSAL',
    name: 'Silent Generator Backup with Operator',
    category: EventServiceCatalogCategory.LIGHTING_AND_SOUND,
    serviceKind: EventServiceCatalogKind.EVENT_SERVICE,
    description: 'Acoustic-enclosure silent diesel generator for uninterrupted stage, kitchen, and hall power backup.',
    defaultUnit: 'day',
    counterType: null,
    preparationMethod: null,
    equipmentSummary: '62.5 kVA silent acoustic DG set, changeover switch, armored cabling',
    staffingSummary: '1 licensed DG operator',
    dimensions: 'Exterior parking footprint (12 ft x 6 ft)',
    materials: 'Acoustic-canopy silent diesel generator set',
    defaultSpecifications: [
      { label: 'Capacity', value: '62.5 kVA Silent DG Backup (configurable up to 125 kVA)' },
    ],
    defaultInclusions: ['Generator positioning, changeover cabling, dedicated operator'],
    defaultExclusions: ['Overtime running beyond event hours if agreed shift exceeded'],
    linkedFoodItemIds: [],
    isProposalOnly: true,
    isActive: true,
  },
  {
    id: 'proposal-vip-buffet-counter',
    code: 'proposal-vip-buffet-counter',
    source: 'CURATED_PROPOSAL',
    name: 'VIP Buffet Counter & Chafing Infrastructure',
    category: EventServiceCatalogCategory.INFRASTRUCTURE_AND_VENUE,
    serviceKind: EventServiceCatalogKind.EVENT_SERVICE,
    description: 'Skirted buffet service line with stainless chafing dishes, service ladles, and insulated warmers.',
    defaultUnit: 'counter',
    counterType: null,
    preparationMethod: null,
    equipmentSummary: 'Buffet tables, pleated linen skirting, roll-top chafing dishes, gel heaters',
    staffingSummary: 'Buffet line setup crew',
    dimensions: '24 ft linear buffet counter setup (adjustable)',
    materials: 'Stainless steel roll-top chafing units, satin pleated skirting',
    defaultSpecifications: [
      { label: 'Equipment', value: 'Roll-top chafing dishes, warmers, pleated skirting' },
    ],
    defaultInclusions: ['Buffet table layout, chafing warmers, serving tongs/spoons'],
    defaultExclusions: ['Dining hall chairs, tables, and guest crockery unless added'],
    linkedFoodItemIds: [],
    isProposalOnly: true,
    isActive: true,
  },
  {
    id: 'proposal-guest-seating',
    code: 'proposal-guest-seating',
    source: 'CURATED_PROPOSAL',
    name: 'Guest Seating, Chair Covers & Dining Tables',
    category: EventServiceCatalogCategory.INFRASTRUCTURE_AND_VENUE,
    serviceKind: EventServiceCatalogKind.EVENT_SERVICE,
    description: 'Banquet chairs with white covers & satin bows paired with covered dining tables.',
    defaultUnit: 'setup',
    counterType: null,
    preparationMethod: null,
    equipmentSummary: 'Guest chairs, fitted covers, round/rectangular dining tables with clean linen',
    staffingSummary: 'Furniture arrangement crew',
    dimensions: 'Arranged to venue seating layout',
    materials: 'Event seating chairs, laundered fabric covers, dining tables with linen',
    defaultSpecifications: [
      { label: 'Setup', value: 'Guest seating chairs with covers + covered dining tables' },
    ],
    defaultInclusions: ['Delivery, floor layout arrangement, covers/linen, pickup'],
    defaultExclusions: ['Damages from fireworks or permanent stains'],
    linkedFoodItemIds: [],
    isProposalOnly: true,
    isActive: true,
  },
  {
    id: 'proposal-live-appam-counter',
    code: 'proposal-live-appam-counter',
    source: 'CURATED_PROPOSAL',
    name: 'Live Appam Counter',
    category: EventServiceCatalogCategory.LIVE_FOOD_COUNTER,
    serviceKind: EventServiceCatalogKind.LIVE_COUNTER,
    description: 'Dedicated live appam counter preparing hot palappam/vellappam fresh on-site. Preparation service only — curries, stews, or side dishes are never automatically included.',
    defaultUnit: 'counter',
    counterType: 'Live Appam Counter',
    preparationMethod: 'On-site live appam skillet preparation to order',
    equipmentSummary: 'Commercial appachatti burners, fermented appam batter vessels, stainless service pass',
    staffingSummary: '1–2 live appam preparation chefs',
    dimensions: '8 ft x 4 ft live station footprint',
    materials: 'Skirted SS live counter, seasoned appachatti pans',
    defaultSpecifications: [
      { label: 'Counter Type', value: 'Live Appam Preparation Counter' },
      { label: 'Preparation', value: 'Fresh live appam cooked to order at counter' },
      { label: 'Equipment', value: 'Appachatti burners, gas cylinders, hot pass, service ladles' },
      { label: 'Staffing', value: 'Dedicated live appam chef(s)' },
    ],
    defaultInclusions: ['Live appam preparation at counter (skillet setup, burners, live chef service)'],
    defaultExclusions: [
      'Curry, stew, kadala curry, roast, or side accompaniments are NOT included automatically — select dishes explicitly if required.',
    ],
    linkedFoodItemIds: [],
    recommendedFoodCategories: ['Breads', 'Vegetable Dishes', 'Chicken Dishes', 'Mutton Dishes', 'Egg Dishes'],
    isProposalOnly: true,
    isActive: true,
  },
  {
    id: 'proposal-live-dosa-counter',
    code: 'proposal-live-dosa-counter',
    source: 'CURATED_PROPOSAL',
    name: 'Live Dosa Counter',
    category: EventServiceCatalogCategory.LIVE_FOOD_COUNTER,
    serviceKind: EventServiceCatalogKind.LIVE_COUNTER,
    description: 'On-site cast-iron tawa dosa station serving crispy dosas hot. Dish varieties and chutneys are configured explicitly from the canonical Food catalog.',
    defaultUnit: 'counter',
    counterType: 'Live Dosa Tawa Counter',
    preparationMethod: 'Live tawa griddling with fresh batter and ghee/oil finish',
    equipmentSummary: 'Commercial thick-plate dosa tawas, batter chill containers, service pass',
    staffingSummary: '1–2 live dosa chefs',
    dimensions: '8 ft x 4 ft live station footprint',
    materials: 'SS live counter frame, seasoned cast-iron dosa plates',
    defaultSpecifications: [
      { label: 'Counter Type', value: 'Live Dosa Tawa Counter' },
      { label: 'Equipment', value: 'Heavy dosa griddle, gas burner unit, serving pass' },
      { label: 'Staffing', value: 'Live dosa master(s)' },
    ],
    defaultInclusions: ['Live dosa preparation station setup and griddle chef service'],
    defaultExclusions: ['Selected dosa varieties, chutneys, and sambar must be added explicitly'],
    linkedFoodItemIds: [],
    recommendedFoodCategories: ['Dosa Varieties', 'SADYA'],
    isProposalOnly: true,
    isActive: true,
  },
  {
    id: 'proposal-live-tea-coffee-counter',
    code: 'proposal-live-tea-coffee-counter',
    source: 'CURATED_PROPOSAL',
    name: 'Live Chaya & Filter Coffee Counter',
    category: EventServiceCatalogCategory.LIVE_FOOD_COUNTER,
    serviceKind: EventServiceCatalogKind.LIVE_COUNTER,
    description: 'Live Kerala tea & filter coffee brewing counter with brass/steel samovar pass. Select beverage dishes explicitly from the Food catalog (preserves legacy Tea (Live)/Filter Coffee (Live) records until reconciled).',
    defaultUnit: 'counter',
    counterType: 'Live Hot Beverage Counter',
    preparationMethod: 'Fresh brewed meter tea, filter coffee decoction, or spiced Sulaimani live service',
    equipmentSummary: 'Samovar/gas boiler, filter coffee brass dabarah/tumbler or disposable cups, insulated milk warmers',
    staffingSummary: '1 live chai/coffee master',
    dimensions: '6 ft x 4 ft counter footprint',
    materials: 'Traditional counter fascia, stainless brewing vessels',
    defaultSpecifications: [
      { label: 'Counter Type', value: 'Live Chaya & Filter Coffee Counter' },
      { label: 'Staffing', value: 'Dedicated live tea/coffee master' },
    ],
    defaultInclusions: ['Live tea/coffee brewing counter setup and service master'],
    defaultExclusions: ['Specific hot beverages or snacks must be selected explicitly from the catalog'],
    linkedFoodItemIds: [],
    recommendedFoodCategories: ['Hot Beverages', 'Herbal Tea', 'Special Thattukada'],
    isProposalOnly: true,
    isActive: true,
  },
  {
    id: 'proposal-old-kerala-thattukada',
    code: 'proposal-old-kerala-thattukada',
    source: 'CURATED_PROPOSAL',
    name: 'Old Kerala Style Thattukada',
    category: EventServiceCatalogCategory.LIVE_FOOD_COUNTER,
    serviceKind: EventServiceCatalogKind.CUSTOM_EXPERIENCE,
    description: 'Customizable heritage Kerala street-side Thattukada experience with rustic thatched bamboo stall, warm filament lighting, live skillet & samovar preparation, and explicit dish/beverage curation across canonical categories.',
    defaultUnit: 'setup',
    counterType: 'Old Kerala Style Thattukada Experience',
    preparationMethod: 'Live traditional tawa frying, piping-hot tea-kadai brewing & platter service',
    equipmentSummary: 'Bamboo/thatched rustic Thattukada stall structure, warm Edison bulb string canopy, commercial iron tawa & kadai burners, samovar boiler, display trays',
    staffingSummary: '1 traditional Thattukada chai master + 1–2 live griddle/snack chefs',
    dimensions: '12 ft x 6 ft heritage Thattukada stall footprint (configurable)',
    materials: 'Bamboo poles, woven coconut-thatch/palm Fascia, warm filament bulbs, cast-iron tawa',
    defaultSpecifications: [
      { label: 'Experience Theme', value: 'Old Kerala Style Thattukada' },
      { label: 'Counter Dimensions', value: '12 ft x 6 ft heritage bamboo & thatched fascia' },
      { label: 'Preparation', value: 'Live hot tawa & samovar preparation on-site' },
      { label: 'Equipment', value: 'Cast-iron tawa, kadai burners, brass/SS samovar, warm bulb lights' },
      { label: 'Staffing', value: 'Thattukada master & live preparation crew' },
    ],
    defaultInclusions: [
      'Traditional Old Kerala Style Thattukada stall structure and rustic lighting ambiance',
      'Live preparation cooking & samovar service equipment with dedicated counter staff',
    ],
    defaultExclusions: [
      'Specific food items and beverages are included only as explicitly selected by the administrator for this quotation',
      'Additional power/water connection beyond standard venue hookup',
    ],
    linkedFoodItemIds: [],
    recommendedFoodCategories: ['Special Thattukada', 'Evening Snacks', 'Malabar Snacks', 'Hot Beverages', 'Beef Dishes', 'Chicken Dishes', 'Fish Dishes'],
    isProposalOnly: true,
    isActive: true,
  },
];

export function mapLegacyNonFoodCategoryToServiceCategory(
  categoryName: string,
): EventServiceCatalogCategory {
  const n = categoryName.toLowerCase();
  if (n.includes('stage') || n.includes('backdrop') || n.includes('mandap')) {
    return EventServiceCatalogCategory.STAGE_AND_BACKDROP;
  }
  if (n.includes('decor') || n.includes('floral')) {
    return EventServiceCatalogCategory.DECORATION_AND_FLORAL;
  }
  if (n.includes('audio') || n.includes('visual') || n.includes('light') || n.includes('sound')) {
    return EventServiceCatalogCategory.LIGHTING_AND_SOUND;
  }
  if (
    n.includes('seating') ||
    n.includes('furniture') ||
    n.includes('dining') ||
    n.includes('infrastructure') ||
    n.includes('tent')
  ) {
    return EventServiceCatalogCategory.INFRASTRUCTURE_AND_VENUE;
  }
  if (n.includes('live') || n.includes('thattukada') || n.includes('counter')) {
    return EventServiceCatalogCategory.LIVE_FOOD_COUNTER;
  }
  return EventServiceCatalogCategory.CUSTOM_SERVICE;
}
