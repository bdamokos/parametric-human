// What the clothes of a figure do between the legs, by their ids alone.
const skirt = /skirt|dress|^(thobe|abaya|kilt|kimono|sari)$/, across = /^(kurta|peacoat|field_jacket|lab_coat|bib_apron|waist_apron)$/;
const some = (list, test) => [...list ?? []].some(item => test.test(item?.id ?? item));

/** Both legs in one tube of cloth, and nothing round each of them: a skirt, a dress or a robe. */
export const wearsSkirt = recipe => some(recipe?.wardrobe, skirt);

/** Cloth from one thigh to the other, so that no hand gets between the knees: also a tunic, a long coat or an apron. */
export const clothOnLap = recipe => wearsSkirt(recipe) || some(recipe?.wardrobe, across) || some(recipe?.accessories, across);
