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
  vxl: [
    { id: 'boot_vxl', name: 'VXL sock boots', text: 'Black and white smoke, scales on the toe.' },
    { id: 'gloves_vxl', name: 'VXL gloves', text: 'Black palm and fingers, the badge on the back.' },
    { id: 'hat_vxl', name: 'VXL bucket hat', text: 'Smoke all round, the badge in front.' },
    { id: 'ball_vxl', name: 'VXL ball', text: 'Smoke on every panel, the badge in front.' },
    { id: 'mask_eye_vxl', name: 'VXL eye mask', text: 'Covers just the eyes.' },
    { id: 'mask_gas_vxl', name: 'VXL gas mask', text: 'Two black filters, the badge in the middle.' },
    { id: 'hat_vxlwave', name: 'VXL wave bucket hat', text: 'Purple and blue waves, the badge in front.' },
    { id: 'mask_eye_vxlwave', name: 'VXL wave eye mask', text: 'Purple waves, the badge on the side.' },
    { id: 'mask_gas_vxlwave', name: 'VXL wave gas mask', text: 'Purple waves and two purple filters.' },
    { id: 'mask_snood_vxl', name: 'VXL snood', text: 'Thick folds, up over the nose.' },
  ],
  ch: [
    { id: 'boot_ch', name: 'CH blossom boots', text: 'White branches on red, a white sock.' },
    { id: 'gloves_ch', name: 'CH gloves', text: 'Blossoms all over, the badge on the cuff.' },
    { id: 'hat_ch', name: 'CH bucket hat', text: 'Red blossoms that fade to a white brim.' },
    { id: 'hat_soda_ch', name: 'CH soda hat', text: 'Two cans, two straws, no hands.' },
    { id: 'mask_eye_ch', name: 'CH eye mask', text: 'Blossoms round the eyes, the badge in the corner.' },
    { id: 'mask_gas_ch', name: 'CH gas mask', text: 'Two filters that fade from red to white.' },
    { id: 'mask_snood_ch', name: 'CH snood', text: 'Thick folds of blossom, up over the nose.' },
  ],
  luke: [
    { id: 'boot_luke', name: 'LUKE galaxy boots', text: 'A whole galaxy, with a planet at the heel.' },
  ],
};
