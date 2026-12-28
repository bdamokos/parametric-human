// Default colours and cloth of each part of an outfit.
export const childOutfits = Object.freeze({
  sweatshirt: { label: 'Sweatshirt, joggers and trainers',
    cloth: { top: ['fleece', '#4f7f8f'], trim: ['rib', '#46717f'], bottom: ['fleece', '#3a4152'], feet: ['canvas', '#e9e6de'], sole: ['calfskin', '#f3f1ec'] } },
  hoodie: { label: 'Hoodie, jeans and trainers',
    cloth: { top: ['fleece', '#8c9299'], trim: ['rib', '#7d838a'], bottom: ['denim', '#3f5a7a'], feet: ['suede', '#2f3b52'], sole: ['calfskin', '#efece4'] } },
  dress: { label: 'Long-sleeved dress, leggings and trainers',
    cloth: { top: ['knit', '#a8485a'], trim: ['rib', '#a8485a'], bottom: ['knit', '#2c3040'], feet: ['canvas', '#d9d3c6'], sole: ['calfskin', '#f3f1ec'] } },
  jacket: { label: 'Padded jacket, trousers and boots',
    cloth: { top: ['nylon', '#c2512f'], trim: ['nylon', '#2d3138'], bottom: ['twill', '#56503f'], feet: ['suede', '#6d4c33'], sole: ['calfskin', '#2b2723'] } },
});

// Hairstyles of the shared library that suit a child's head.
export const childHair = Object.freeze(['textured_crop', 'side_part', 'short', 'pixie', 'bob', 'french_bob', 'lob',
  'ponytail', 'low_ponytail', 'twin_braids', 'side_braid', 'half_up', 'long_straight', 'short_curls', 'curly_bob', 'afro', 'twist_out']);

// Hats of the shared library that suit one.
export const childHeadwear = Object.freeze(['beanie', 'baseball_cap', 'bucket_hat', 'sun_hat', 'fedora']);
