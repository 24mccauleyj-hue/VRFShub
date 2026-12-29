'use strict';

/* The items of every league. The key is the league's key on the owner page (small letters).
   An item must also be in the game under the same id, marked as a league item, and its picture in assets/items/<id>.png.
   { id: 'vlo_boot', name: 'VLO boots', text: 'Short line about it' } */
module.exports = {
  vlo: [
    { id: 'boot_vlo', name: 'VLO boots', text: 'Scales over the toes, a snake on both sides.' },
    { id: 'boot_vlohigh', name: 'VLO high boots', text: 'With a knitted sock and two blue bands.' },
    { id: 'gloves_vlo', name: 'VLO gloves', text: 'A snake across the back.' },
    { id: 'hat_vlo', name: 'VLO bucket hat', text: 'Scales round the brim.' },
    { id: 'mask_vlo', name: 'VLO eye mask', text: 'The snake over one eye.' },
    { id: 'mask_gas_vlo', name: 'VLO gas mask', text: 'Two big filters.' },
    { id: 'mask_snood_vlo', name: 'VLO snood', text: 'The snake wraps round your face.' },
    { id: 'ball_vlo', name: 'VLO ball', text: 'Black and electric blue.' },
  ],
  fksl: [],
};
