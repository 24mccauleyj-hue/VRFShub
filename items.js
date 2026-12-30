'use strict';

/* The items of every league. The key is the league's key on the owner page (small letters).
   An item must also be in the game under the same id, marked as a league item, and its picture in assets/items/<id>.png.
   { id: 'boot_fksl', name: 'FKSL boots', text: 'Short line about it' } */
module.exports = {
  fksl: [],
  fvl: [
    { id: 'hat_fvl', name: 'FVL bucket hat', text: 'Arrows and stars all round, the badge in front.' },
    { id: 'boot_fvl', name: 'FVL sock boots', text: 'A knitted sock with two white bands.' },
    { id: 'boot_fvlroley', name: 'FVL Roley Fabi boots', text: 'No laces, and the names under the sole.' },
    { id: 'mask_balaclava_fvl', name: 'FVL balaclava', text: 'Covers everything but your eyes.' },
  ],
  ksl: [
    { id: 'boot_ksl', name: 'KSL Fade boots', text: 'White to neon paint, with GYOKERES on the side.' },
    { id: 'hat_ksl', name: 'KSL bucket hat', text: 'Dripping KSL in front, GYOKERES on the brim.' },
    { id: 'mask_gas_ksl', name: 'KSL gas mask', text: 'Star filters, KSL in front and at the back.' },
  ],
  bfa: [],
  uvl: [
    { id: 'boot_uvl', name: 'UVL sock boots', text: 'Long, thick and loud. Designed by Dawn.' },
    { id: 'hat_uvl', name: 'UVL bucket hat', text: 'Pink mountains all round, the badge in front.' },
    { id: 'mask_balaclava_uvl', name: 'UVL balaclava', text: 'Cyan sky, pink mountains, only your eyes left.' },
  ],
  vrfn: [],
  vxl: [],
  luke: [
    { id: 'boot_luke', name: 'LUKE galaxy boots', text: 'A whole galaxy, with a planet at the heel.' },
  ],
};
