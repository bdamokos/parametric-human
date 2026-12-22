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

export const head = (yaw, pitch = 0, more) => ({ joints: { head: { yaw, pitch }, ...more } });
