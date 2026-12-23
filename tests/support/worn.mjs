// What figures wear in the tests of hair over clothes and accessories.
export const outfits = {
  jacket: { wardrobe: ['jacket'] },
  blazer: { wardrobe: ['oxford_shirt', 'blazer'] },
  hoodie: { wardrobe: ['hoodie'] },
  scarf: { wardrobe: ['basic_top'], accessories: ['knit_scarf'] },
  backpack: { wardrobe: ['basic_top'], accessories: ['backpack'] },
  crossbody: { wardrobe: ['basic_top'], accessories: [{ id: 'crossbody_bag', side: 'r' }] },
  headphones: { wardrobe: ['basic_top'], accessories: ['headphones_everyday'] },
  implant: { wardrobe: ['basic_top'], accessories: [{ id: 'cochlear_implant', socket: 'ear_r' }] },
};

// The arms hang, as they do on anyone whose hair lies on the shoulders.
const arm = { abduct: 12 }, elbow = { flex: 7 };
export const relaxed = { shoulder_l: arm, shoulder_r: arm, elbow_l: elbow, elbow_r: elbow };
export const head = (yaw, pitch = 0, more) => ({ joints: { ...relaxed, head: { yaw, pitch }, ...more } });
