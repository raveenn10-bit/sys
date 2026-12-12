// Paint & hardware product catalogue (62 products with studio photos).
// Prices are intentionally 0 — the owner sets real prices from Inventory.
export interface CatalogUnit { unit: string; label: string; factor: number }
export interface CatalogProduct { id: string; sku: string; name: string; brand: string; category: string; base: string; size: string; desc: string; image: string; units: CatalogUnit[] }

export const CATALOG_PRODUCTS: CatalogProduct[] = [
  {
    "id": "prod_cat_dulux_pentalite",
    "sku": "SPC-CAT-001",
    "name": "Dulux Pentalite",
    "brand": "Dulux",
    "category": "cat_emulsion",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Dulux interior emulsion with a smooth finish for everyday living spaces.",
    "image": "/assets/products/dulux-pentalite.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_superkote_interior",
    "sku": "SPC-CAT-002",
    "name": "Dulux SuperKote Interior",
    "brand": "Dulux",
    "category": "cat_emulsion",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Dulux SuperKote interior emulsion for walls and ceilings.",
    "image": "/assets/products/dulux-superkote-interior.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_superkote_smartchoice_interior",
    "sku": "SPC-CAT-003",
    "name": "Dulux SuperKote SmartChoice Interior",
    "brand": "Dulux",
    "category": "cat_emulsion",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Value interior emulsion from the Dulux SuperKote range.",
    "image": "/assets/products/dulux-superkote-smartchoice-interior.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_light_and_space",
    "sku": "SPC-CAT-004",
    "name": "Dulux Light & Space",
    "brand": "Dulux",
    "category": "cat_emulsion",
    "base": "u_l",
    "size": "1L / 5L",
    "desc": "Light-reflecting interior emulsion that helps rooms feel brighter.",
    "image": "/assets/products/dulux-light-and-space.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "5 Litre Tin",
        "factor": 5000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_easycare",
    "sku": "SPC-CAT-005",
    "name": "Dulux EasyCare",
    "brand": "Dulux",
    "category": "cat_emulsion",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Washable Dulux interior emulsion for busy family homes.",
    "image": "/assets/products/dulux-easycare.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_ambiance",
    "sku": "SPC-CAT-006",
    "name": "Dulux Ambiance",
    "brand": "Dulux",
    "category": "cat_emulsion",
    "base": "u_l",
    "size": "1L / 5L",
    "desc": "Premium Dulux interior emulsion.",
    "image": "/assets/products/dulux-ambiance.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "5 Litre Tin",
        "factor": 5000
      }
    ]
  },
  {
    "id": "prod_cat_multilac_premium_sheen_emulsion",
    "sku": "SPC-CAT-007",
    "name": "Multilac Premium Sheen Emulsion",
    "brand": "Multilac",
    "category": "cat_emulsion",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Multilac interior emulsion with a soft sheen finish.",
    "image": "/assets/products/multilac-premium-sheen-emulsion.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_nippon_emulsion",
    "sku": "SPC-CAT-008",
    "name": "Nippon Paint Nippolac Emulsion",
    "brand": "Nippon Paint",
    "category": "cat_emulsion",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Nippon Paint emulsion paint for interior use.",
    "image": "/assets/products/nippon-emulsion.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_asian_paints_classique_glo",
    "sku": "SPC-CAT-009",
    "name": "Asian Paints Causeway Classique GLO",
    "brand": "Causeway",
    "category": "cat_emulsion",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Premium interior emulsion with an elegant sheen.",
    "image": "/assets/products/asian-paints-classique-glo.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_weathershield",
    "sku": "SPC-CAT-010",
    "name": "Dulux Weathershield",
    "brand": "Dulux",
    "category": "cat_weather",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Dulux Weathershield all-weather protection for exterior walls.",
    "image": "/assets/products/dulux-weathershield.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_weathershield_powerflexx",
    "sku": "SPC-CAT-011",
    "name": "Dulux Weathershield Powerflexx",
    "brand": "Dulux",
    "category": "cat_weather",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Top-of-range Dulux exterior paint for maximum weather protection.",
    "image": "/assets/products/dulux-weathershield-powerflexx.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_superkote_exterior",
    "sku": "SPC-CAT-012",
    "name": "Dulux SuperKote Exterior",
    "brand": "Dulux",
    "category": "cat_weather",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Dulux SuperKote exterior emulsion for outside walls.",
    "image": "/assets/products/dulux-superkote-exterior.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_superkote_smartchoice_exterior",
    "sku": "SPC-CAT-013",
    "name": "Dulux SuperKote SmartChoice Exterior",
    "brand": "Dulux",
    "category": "cat_weather",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Value exterior emulsion from the Dulux SuperKote range.",
    "image": "/assets/products/dulux-superkote-smartchoice-exterior.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_multilac_weather_guard",
    "sku": "SPC-CAT-014",
    "name": "Multilac Weather Guard Ultra",
    "brand": "Multilac",
    "category": "cat_weather",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Multilac exterior emulsion with UV protection.",
    "image": "/assets/products/multilac-weather-guard.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_nippon_weatherproof",
    "sku": "SPC-CAT-015",
    "name": "Nippon Paint Nippolac Weatherproof",
    "brand": "Nippon Paint",
    "category": "cat_weather",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Nippon exterior emulsion that resists harsh weather and algae, keeping homes looking better for longer.",
    "image": "/assets/products/nippon-weatherproof.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_asian_paints_apex_shield",
    "sku": "SPC-CAT-016",
    "name": "Asian Paints Causeway Apex Shield",
    "brand": "Causeway",
    "category": "cat_weather",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Weather resistant exterior emulsion with dirt and algae resistance and a 5-year performance warranty.",
    "image": "/assets/products/asian-paints-apex-shield.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_gloss_plus",
    "sku": "SPC-CAT-017",
    "name": "Dulux Gloss Plus",
    "brand": "Dulux",
    "category": "cat_enamel",
    "base": "u_l",
    "size": "500ml / 1L / 4L",
    "desc": "Gloss enamel for interior and exterior wood and steel.",
    "image": "/assets/products/dulux-gloss-plus.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "500ml Tin",
        "factor": 500
      },
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_aquatech_waterproofing",
    "sku": "SPC-CAT-018",
    "name": "Dulux AquaTech Premium Waterproofing Paint",
    "brand": "Dulux",
    "category": "cat_waterproof",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Premium waterproofing paint for vertical walls.",
    "image": "/assets/products/dulux-aquatech-waterproofing.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_aquatech_fungicidal_wash",
    "sku": "SPC-CAT-019",
    "name": "Dulux AquaTech Fungicidal Wash",
    "brand": "Dulux",
    "category": "cat_waterproof",
    "base": "u_l",
    "size": "5L",
    "desc": "Surface wash that prevents regrowth of fungus before painting.",
    "image": "/assets/products/dulux-aquatech-fungicidal-wash.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "5 Litre Tin",
        "factor": 5000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_woodguard_stain",
    "sku": "SPC-CAT-020",
    "name": "Dulux WoodGuard Water-Based Exterior & Interior Stain",
    "brand": "Dulux",
    "category": "cat_wood",
    "base": "u_l",
    "size": "500ml / 1L / 4L",
    "desc": "Ready-to-use water-based wood stain.",
    "image": "/assets/products/dulux-woodguard-stain.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "500ml Tin",
        "factor": 500
      },
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_woodguard_deck_protector",
    "sku": "SPC-CAT-021",
    "name": "Dulux WoodGuard Water-Based Exterior Deck & Furniture Protector",
    "brand": "Dulux",
    "category": "cat_wood",
    "base": "u_l",
    "size": "500ml / 1L / 4L",
    "desc": "Water-based protector for exterior decks and furniture.",
    "image": "/assets/products/dulux-woodguard-deck-protector.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "500ml Tin",
        "factor": 500
      },
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_woodguard_topcoat",
    "sku": "SPC-CAT-022",
    "name": "Dulux WoodGuard Water-Based Exterior & Interior Topcoat",
    "brand": "Dulux",
    "category": "cat_wood",
    "base": "u_l",
    "size": "500ml / 1L / 4L",
    "desc": "Water-based clear topcoat for wood in gloss, semi gloss and true matte.",
    "image": "/assets/products/dulux-woodguard-topcoat.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "500ml Tin",
        "factor": 500
      },
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_woodguard_pu_floor",
    "sku": "SPC-CAT-023",
    "name": "Dulux WoodGuard Water-Based Interior PU Floor Coating",
    "brand": "Dulux",
    "category": "cat_wood",
    "base": "u_l",
    "size": "1L / 5L",
    "desc": "Water-based PU coating for interior wooden floors.",
    "image": "/assets/products/dulux-woodguard-pu-floor.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "5 Litre Tin",
        "factor": 5000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_stellar_enamel",
    "sku": "SPC-CAT-024",
    "name": "Dulux Stellar High Gloss Enamel",
    "brand": "Dulux",
    "category": "cat_enamel",
    "base": "u_l",
    "size": "500ml / 1L / 4L",
    "desc": "Solvent-based high gloss enamel with Diamond Strong formula for a long-lasting mirror-like finish on wood and metal.",
    "image": "/assets/products/dulux-stellar-enamel.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "500ml Tin",
        "factor": 500
      },
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_superkote_enamel",
    "sku": "SPC-CAT-025",
    "name": "Dulux SuperKote Super Gloss Enamel",
    "brand": "Dulux",
    "category": "cat_enamel",
    "base": "u_l",
    "size": "500ml / 1L / 4L",
    "desc": "High gloss enamel with a mirror-like finish, high opacity and fast drying for wood and metal.",
    "image": "/assets/products/dulux-superkote-enamel.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "500ml Tin",
        "factor": 500
      },
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      }
    ]
  },
  {
    "id": "prod_cat_multilac_premium_gloss_enamel",
    "sku": "SPC-CAT-026",
    "name": "Multilac Premium Gloss Enamel",
    "brand": "Multilac",
    "category": "cat_enamel",
    "base": "u_l",
    "size": "500ml / 1L / 4L",
    "desc": "Alkyd gloss enamel for wood and metal with long-lasting shine. Lead safe.",
    "image": "/assets/products/multilac-premium-gloss-enamel.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "500ml Tin",
        "factor": 500
      },
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      }
    ]
  },
  {
    "id": "prod_cat_multilac_premium_matt_enamel",
    "sku": "SPC-CAT-027",
    "name": "Multilac Premium Matt Enamel",
    "brand": "Multilac",
    "category": "cat_enamel",
    "base": "u_l",
    "size": "500ml / 1L / 4L",
    "desc": "Alkyd matt enamel for wood and metal with a smooth, low-sheen finish. Lead safe.",
    "image": "/assets/products/multilac-premium-matt-enamel.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "500ml Tin",
        "factor": 500
      },
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_bright_aluminium",
    "sku": "SPC-CAT-028",
    "name": "Dulux Bright Aluminium",
    "brand": "Dulux",
    "category": "cat_enamel",
    "base": "u_l",
    "size": "500ml / 1L / 4L",
    "desc": "Dulux bright aluminium finish for metal and wood.",
    "image": "/assets/products/dulux-bright-aluminium.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "500ml Tin",
        "factor": 500
      },
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      }
    ]
  },
  {
    "id": "prod_cat_multilac_bright_aluminium",
    "sku": "SPC-CAT-029",
    "name": "Multilac Bright Aluminium",
    "brand": "Multilac",
    "category": "cat_enamel",
    "base": "u_l",
    "size": "500ml / 1L / 4L",
    "desc": "Heat and rust resistant bright aluminium paint for metal and wood, interior and exterior. Lead safe.",
    "image": "/assets/products/multilac-bright-aluminium.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "500ml Tin",
        "factor": 500
      },
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_aquatech_damp_protect",
    "sku": "SPC-CAT-030",
    "name": "Dulux AquaTech Damp Protect",
    "brand": "Dulux",
    "category": "cat_waterproof",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Premium 8-in-1 waterproofing top coat for exterior vertical walls with HydroResist technology.",
    "image": "/assets/products/dulux-aquatech-damp-protect.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_multilac_3in1_waterproofing",
    "sku": "SPC-CAT-031",
    "name": "Multilac 3 in 1 Waterproofing Paint",
    "brand": "Multilac",
    "category": "cat_waterproof",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "All-in-one waterproofing super brilliant white for exterior and interior walls, bathrooms and roofs. Nano UVR Plus with heat shield.",
    "image": "/assets/products/multilac-3in1-waterproofing.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_causeway_aqua_safe",
    "sku": "SPC-CAT-032",
    "name": "Asian Paints Causeway SmartCare Aqua Safe",
    "brand": "Causeway",
    "category": "cat_waterproof",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Premium 6-in-1 exterior waterproofing with Rain Guard technology, anti-dirt and algae resistance. 3 year waterproofing warranty.",
    "image": "/assets/products/causeway-aqua-safe.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_wapp_waterproofing",
    "sku": "SPC-CAT-033",
    "name": "WAPP The Ultimate Waterproofing Paint",
    "brand": "WAPP",
    "category": "cat_waterproof",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Water-based acrylic waterproofing for blind walls, parapet walls, terraces and concrete surfaces. Truly Sri Lankan.",
    "image": "/assets/products/wapp-waterproofing.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_thames_aquaseale",
    "sku": "SPC-CAT-034",
    "name": "Thames Aquaseale Weather Coat",
    "brand": "Thames",
    "category": "cat_waterproof",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "3-in-1 water repellent coating: waterproofing, weather shield and fungus-resistant roofing paint.",
    "image": "/assets/products/thames-aquaseale.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_weathershield_roof",
    "sku": "SPC-CAT-035",
    "name": "Dulux Weathershield Roof",
    "brand": "Dulux",
    "category": "cat_roofing",
    "base": "u_l",
    "size": "1L / 4L / 10L",
    "desc": "Premium 100% acrylic water-based roof paint. Repels rain, fights fungus, UV protect colour lock technology.",
    "image": "/assets/products/dulux-weathershield-roof.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      }
    ]
  },
  {
    "id": "prod_cat_nippon_roofing_paint",
    "sku": "SPC-CAT-036",
    "name": "Nippon Paint Nippolac Roofing Paint (W/B)",
    "brand": "Nippon Paint",
    "category": "cat_roofing",
    "base": "u_l",
    "size": "1L / 4L / 10L",
    "desc": "Low sheen elastomeric acrylic roof paint that resists fungal and algal growth, fading, flaking and harsh tropical weather.",
    "image": "/assets/products/nippon-roofing-paint.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_acrylic_wall_filler",
    "sku": "SPC-CAT-037",
    "name": "Dulux Acrylic Wall Filler",
    "brand": "Dulux",
    "category": "cat_putty",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Dulux acrylic wall filler for a smooth base before painting.",
    "image": "/assets/products/dulux-acrylic-wall-filler.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_superkote_wall_filler",
    "sku": "SPC-CAT-038",
    "name": "Dulux SuperKote Wall Filler",
    "brand": "Dulux",
    "category": "cat_putty",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Dulux SuperKote wall filler for smoothing interior and exterior walls.",
    "image": "/assets/products/dulux-superkote-wall-filler.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_multilac_acrylic_wall_filler",
    "sku": "SPC-CAT-039",
    "name": "Multilac Acrylic Wall Filler (Interior)",
    "brand": "Multilac",
    "category": "cat_putty",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Multilac acrylic wall filler for interior walls.",
    "image": "/assets/products/multilac-acrylic-wall-filler.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_multilac_exterior_wall_filler",
    "sku": "SPC-CAT-040",
    "name": "Multilac Exterior Wall Filler",
    "brand": "Multilac",
    "category": "cat_putty",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Multilac wall filler for exterior walls.",
    "image": "/assets/products/multilac-exterior-wall-filler.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_sf_wall_filler",
    "sku": "SPC-CAT-041",
    "name": "SF Interior & Exterior Wall Filler",
    "brand": "SF",
    "category": "cat_putty",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "SF Eco wall filler for interior and exterior walls.",
    "image": "/assets/products/sf-wall-filler.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_nippon_wall_filler",
    "sku": "SPC-CAT-042",
    "name": "Nippon Paint Wall Filler",
    "brand": "Nippon Paint",
    "category": "cat_putty",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Nippon interior wall filler that seals and smooths walls before painting.",
    "image": "/assets/products/nippon-wall-filler.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_causeway_wall_filler",
    "sku": "SPC-CAT-043",
    "name": "Asian Paints Causeway Acrylic Wall Filler",
    "brand": "Causeway",
    "category": "cat_putty",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Acrylic wall filler undercoat for interior walls: better whiteness, no chalking, better filling and hiding.",
    "image": "/assets/products/causeway-wall-filler.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_universal_wall_filler",
    "sku": "SPC-CAT-044",
    "name": "Universal Wall Filler",
    "brand": "Universal Paint",
    "category": "cat_putty",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Universal Paints wall filler that reduces paint consumption and gives a smooth base. Not for exterior walls.",
    "image": "/assets/products/universal-wall-filler.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_crack_bridging_primer",
    "sku": "SPC-CAT-045",
    "name": "Dulux Weathershield Crack Bridging Wall Primer",
    "brand": "Dulux",
    "category": "cat_primers",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Crack bridging wall primer that prevents moisture penetration, resists alkali attack, enhances colour and improves coverage by 30%.",
    "image": "/assets/products/dulux-crack-bridging-primer.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_dulux_interior_exterior_sealer",
    "sku": "SPC-CAT-046",
    "name": "Dulux Exterior/Interior Sealer",
    "brand": "Dulux",
    "category": "cat_primers",
    "base": "u_l",
    "size": "1L / 4L / 20L",
    "desc": "Water-based masonry sealer for new and previously painted walls with good alkali and efflorescence resistance.",
    "image": "/assets/products/dulux-interior-exterior-sealer.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_multilac_speed_primer",
    "sku": "SPC-CAT-047",
    "name": "Multilac 3 in 1 Alkali Resistant Speed Primer",
    "brand": "Multilac",
    "category": "cat_primers",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Alkali resistant speed primer for interior and exterior walls, concrete and plaster. Prevents white patches on walls. Lead safe.",
    "image": "/assets/products/multilac-speed-primer.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_nippon_exterior_sealer",
    "sku": "SPC-CAT-048",
    "name": "Nippon Paint Nippolac Exterior Sealer",
    "brand": "Nippon Paint",
    "category": "cat_primers",
    "base": "u_l",
    "size": "1L / 4L / 10L / 20L",
    "desc": "Water-based 100% acrylic primer with excellent resistance to efflorescence, alkali and harsh weather. Recommended under roofing paint.",
    "image": "/assets/products/nippon-exterior-sealer.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_multilac_wall_filler_skim_coat",
    "sku": "SPC-CAT-049",
    "name": "Multilac Wall Filler & Skim Coat",
    "brand": "Multilac",
    "category": "cat_putty",
    "base": "u_kg",
    "size": "5kg / 20kg",
    "desc": "Fine-grade cementitious skim coat for levelling plastered interior and exterior walls.",
    "image": "/assets/products/multilac-wall-filler-skim-coat.webp",
    "units": [
      {
        "unit": "u_bag",
        "label": "5 kg Bag",
        "factor": 5000
      },
      {
        "unit": "u_bag",
        "label": "20 kg Bag",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_nippon_skim_coat_putty",
    "sku": "SPC-CAT-050",
    "name": "Nippon Skim Coat Putty",
    "brand": "Nippon Paint",
    "category": "cat_putty",
    "base": "u_kg",
    "size": "1kg / 5kg / 20kg",
    "desc": "Ready-mixed acrylic putty for ultra-smooth interior wall preparation before emulsion.",
    "image": "/assets/products/nippon-skim-coat-putty.webp",
    "units": [
      {
        "unit": "u_pack",
        "label": "1 kg Pack",
        "factor": 1000
      },
      {
        "unit": "u_bag",
        "label": "5 kg Bag",
        "factor": 5000
      },
      {
        "unit": "u_bag",
        "label": "20 kg Bag",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_causeway_alkali_resistant_wall_primer",
    "sku": "SPC-CAT-051",
    "name": "Causeway Alkali-Resistant Wall Primer",
    "brand": "Causeway",
    "category": "cat_primers",
    "base": "u_l",
    "size": "1L / 4L / 10L",
    "desc": "High-adhesion undercoat sealing fresh masonry and preventing efflorescence.",
    "image": "/assets/products/causeway-alkali-resistant-wall-primer.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      }
    ]
  },
  {
    "id": "prod_cat_jat_woodcare_teak_stain",
    "sku": "SPC-CAT-052",
    "name": "JAT Woodcare Teak Stain",
    "brand": "JAT Holdings",
    "category": "cat_wood",
    "base": "u_l",
    "size": "500ml / 1L / 4L",
    "desc": "Deep-penetrating timber stain highlighting natural grain on doors, frames, and furniture.",
    "image": "/assets/products/jat-woodcare-teak-stain.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "500ml Tin",
        "factor": 500
      },
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      }
    ]
  },
  {
    "id": "prod_cat_jat_sayerlack_polyurethane_top_coat",
    "sku": "SPC-CAT-053",
    "name": "JAT Sayerlack Polyurethane Top Coat",
    "brand": "JAT Holdings",
    "category": "cat_wood",
    "base": "u_l",
    "size": "500ml / 1L / 4L",
    "desc": "Scratch- and moisture-resistant clear polyurethane finish for interior and exterior timber.",
    "image": "/assets/products/jat-sayerlack-polyurethane-top-coat.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "500ml Tin",
        "factor": 500
      },
      {
        "unit": "u_tin",
        "label": "1 Litre Tin",
        "factor": 1000
      },
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      }
    ]
  },
  {
    "id": "prod_cat_nippon_aqua_proof_7_in_1",
    "sku": "SPC-CAT-054",
    "name": "Nippon Aqua Proof 7 in 1",
    "brand": "Nippon Paint",
    "category": "cat_waterproof",
    "base": "u_l",
    "size": "4L / 10L / 20L",
    "desc": "Seamless elastomeric waterproofing membrane for flat concrete slabs and parapet walls.",
    "image": "/assets/products/nippon-aqua-proof-7-in-1.webp",
    "units": [
      {
        "unit": "u_tin",
        "label": "4 Litre Tin",
        "factor": 4000
      },
      {
        "unit": "u_bkt",
        "label": "10 Litre Bucket",
        "factor": 10000
      },
      {
        "unit": "u_bkt",
        "label": "20 Litre Bucket",
        "factor": 20000
      }
    ]
  },
  {
    "id": "prod_cat_pro_natural_bristle_brush_set_3_pack",
    "sku": "SPC-CAT-055",
    "name": "Pro Natural Bristle Brush Set (3-Pack)",
    "brand": "Sureshan Pro Tools",
    "category": "cat_tools",
    "base": "u_pcs",
    "size": "2\" + 3\" + 4\" Set",
    "desc": "Low-shed natural bristle brushes with stainless ferrules for smooth emulsion and enamel flow.",
    "image": "/assets/products/pro-natural-bristle-brush-set-3-pack.webp",
    "units": [
      {
        "unit": "u_pcs",
        "label": "2\" + 3\" + 4\" Set",
        "factor": 1000
      }
    ]
  },
  {
    "id": "prod_cat_precision_angled_sash_brush",
    "sku": "SPC-CAT-056",
    "name": "Precision Angled Sash Brush",
    "brand": "Sureshan Pro Tools",
    "category": "cat_tools",
    "base": "u_pcs",
    "size": "2\" / 2.5\"",
    "desc": "Tapered angled filaments for crisp cutting-in along ceilings, skirting, and window frames.",
    "image": "/assets/products/precision-angled-sash-brush.webp",
    "units": [
      {
        "unit": "u_pcs",
        "label": "2\"",
        "factor": 1000
      },
      {
        "unit": "u_pcs",
        "label": "2.5\"",
        "factor": 1000
      }
    ]
  },
  {
    "id": "prod_cat_microfiber_9_inch_paint_roller",
    "sku": "SPC-CAT-057",
    "name": "Microfiber 9-Inch Paint Roller",
    "brand": "Sureshan Pro Tools",
    "category": "cat_tools",
    "base": "u_pcs",
    "size": "9\" Standard / 9\" Heavy Pile",
    "desc": "High-capacity lint-free microfiber sleeve on a balanced ergonomic cage frame.",
    "image": "/assets/products/microfiber-9-inch-paint-roller.webp",
    "units": [
      {
        "unit": "u_pcs",
        "label": "9\" Standard",
        "factor": 1000
      },
      {
        "unit": "u_pcs",
        "label": "9\" Heavy Pile",
        "factor": 1000
      }
    ]
  },
  {
    "id": "prod_cat_roller_tray_extension_pole_kit",
    "sku": "SPC-CAT-058",
    "name": "Roller Tray & Extension Pole Kit",
    "brand": "Sureshan Pro Tools",
    "category": "cat_tools",
    "base": "u_pcs",
    "size": "Complete 3-Piece Kit",
    "desc": "Ribbed metal paint tray, telescopic aluminum pole, and 4-inch mini detail roller.",
    "image": "/assets/products/roller-tray-extension-pole-kit.webp",
    "units": [
      {
        "unit": "u_pcs",
        "label": "Complete 3-Piece Kit",
        "factor": 1000
      }
    ]
  },
  {
    "id": "prod_cat_stainless_putty_knife_scraper_set",
    "sku": "SPC-CAT-059",
    "name": "Stainless Putty Knife & Scraper Set",
    "brand": "Sureshan Pro Tools",
    "category": "cat_tools",
    "base": "u_pcs",
    "size": "1\" + 2\" + 4\" Set",
    "desc": "Flexible rust-resistant blades with brass-riveted hardwood handles for putty and scraping.",
    "image": "/assets/products/stainless-putty-knife-scraper-set.webp",
    "units": [
      {
        "unit": "u_pcs",
        "label": "1\" + 2\" + 4\" Set",
        "factor": 1000
      }
    ]
  },
  {
    "id": "prod_cat_masking_tape_wet_dry_sandpaper_pack",
    "sku": "SPC-CAT-060",
    "name": "Masking Tape & Wet/Dry Sandpaper Pack",
    "brand": "Sureshan Pro Tools",
    "category": "cat_tools",
    "base": "u_pcs",
    "size": "18mm + 24mm + P120/P240",
    "desc": "Clean-release painter's masking tapes paired with assorted wet-and-dry abrasive sheets.",
    "image": "/assets/products/masking-tape-wet-dry-sandpaper-pack.webp",
    "units": [
      {
        "unit": "u_pcs",
        "label": "18mm + 24mm + P120/P240",
        "factor": 1000
      }
    ]
  },
  {
    "id": "prod_cat_neutral_silicone_sealant_caulking_gun",
    "sku": "SPC-CAT-061",
    "name": "Neutral Silicone Sealant & Caulking Gun",
    "brand": "Sureshan Pro Tools",
    "category": "cat_tools",
    "base": "u_pcs",
    "size": "300ml + Gun / 300ml Cartridge",
    "desc": "Weatherproof neutral-cure silicone sealant with a heavy-duty steel skeleton caulking gun.",
    "image": "/assets/products/neutral-silicone-sealant-caulking-gun.webp",
    "units": [
      {
        "unit": "u_pcs",
        "label": "300ml + Gun",
        "factor": 1000
      },
      {
        "unit": "u_pcs",
        "label": "300ml Cartridge",
        "factor": 1000
      }
    ]
  },
  {
    "id": "prod_cat_stainless_hinges_brass_padlock_kit",
    "sku": "SPC-CAT-062",
    "name": "Stainless Hinges & Brass Padlock Kit",
    "brand": "Sureshan Pro Tools",
    "category": "cat_tools",
    "base": "u_pcs",
    "size": "Standard Door Set",
    "desc": "Heavy-duty stainless steel butt hinges, solid brass padlock, and matching mounting screws.",
    "image": "/assets/products/stainless-hinges-brass-padlock-kit.webp",
    "units": [
      {
        "unit": "u_pcs",
        "label": "Standard Door Set",
        "factor": 1000
      }
    ]
  }
];
