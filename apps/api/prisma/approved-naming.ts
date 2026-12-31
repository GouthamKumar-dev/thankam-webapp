/** The ten naming-only changes explicitly authorized for Phase 3B.2. */
export const approvedNaming = [
  { id: 'bc4ee8b3-144f-43ba-9487-c356b327478a', oldName: 'Veg Biriyani', newName: 'Vegetable Biriyani', categoryPath: 'Food > GENERAL > Dum Biriyani' },
  { id: 'b29d2efc-bb12-44ce-8c93-85abddf489aa', oldName: 'Alfahm Mandhi', newName: 'Alfahm Mandi', categoryPath: 'Food > GENERAL > Mandhi' },
  { id: '06ec7bb3-9c94-4cde-81a1-91f784f9a3f8', oldName: 'Beef Mandhi', newName: 'Beef Mandi', categoryPath: 'Food > GENERAL > Mandhi' },
  { id: '23d6c7d3-6f54-4ef2-9b78-306e3556eb25', oldName: 'Chicken Mandhi', newName: 'Chicken Mandi', categoryPath: 'Food > GENERAL > Mandhi' },
  { id: '53bfff5d-c044-45b5-9500-b2b19a00e7b3', oldName: 'Fish Mandhi', newName: 'Fish Mandi', categoryPath: 'Food > GENERAL > Mandhi' },
  { id: 'a9a45589-e405-47d8-9967-603a10944e6a', oldName: 'Mutton Mandhi', newName: 'Mutton Mandi', categoryPath: 'Food > GENERAL > Mandhi' },
  { id: 'b934a18c-a9ab-4612-8849-dd814baba5d0', oldName: 'Veg Noodles', newName: 'Vegetable Noodles', categoryPath: 'Food > GENERAL > Noodles' },
  { id: '1782c2f6-95bf-44f4-9ee7-d702ef4c6525', oldName: 'Veg Fried Rice', newName: 'Vegetable Fried Rice', categoryPath: 'Food > GENERAL > Rice Varieties' },
  { id: '1d5641a2-9ab9-4d2c-ac2a-5e9f1b43c591', oldName: 'Veg Momos', newName: 'Vegetable Momos', categoryPath: 'Food > GENERAL > Starters' },
  { id: 'b2a02d50-b83e-4123-83c6-1a81ad046380', oldName: 'Aviyal', newName: 'Avial', categoryPath: 'Food > SADYA' },
] as const;

export function approvedSeedName(categoryPath: string, name: string) {
  return approvedNaming.find(row => row.categoryPath === categoryPath && (row.oldName === name || row.newName === name));
}
