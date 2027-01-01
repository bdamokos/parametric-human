// Written by scripts/ladder/costs.mjs. Draws, thousands of vertices, shaded
// megapixels for a figure 1000 px tall, and milliseconds per pose. The fill of
// cloth, hair and trim is per megapixel that an item covers, its area. ladder.mjs
// says how to read the items.
export default {
  device: {"name":"ANGLE (Intel, Vulkan 1.4.354 (Intel(R) Arc(tm) Graphics (MTL) (0x00007D55)), Intel open-source Mesa driver)","draw":0.00119,"vertex":0.0041,"pixel":0.46,"hook":1}, loop: 0.6, light: 0.91,
  work: {
    body: {"coarse":{"draws":6,"vertices":18,"fill":1.3},"full":{"draws":4,"vertices":30,"fill":1.4},"round":{"draws":4,"vertices":62,"fill":3},"smooth":{"draws":4,"vertices":110,"fill":3.4},"displaced":{"draws":4,"vertices":110,"fill":3.4}},
    skin: {"plain":{},"mapped":{"draws":10,"vertices":18,"fill":1.2},"layered":{"draws":10,"vertices":18,"fill":1.4}},
    eyes: {"painted":{"draws":2,"vertices":1.7,"fill":0.32},"layered":{"draws":5,"vertices":13,"fill":0.84},"fine":{"draws":5,"vertices":25,"fill":0.89}},
    hair: {"solid":{"fill":0.93},"cards":{"fill":8},"dense":{"fill":16},"strands":{"fill":16}},
    cloth: {"plain":{"fill":2.9},"woven":{"fill":7.2},"draped":{"fill":8.3}},
    trim: {"simple":{"fill":8.5},"fitted":{"fill":23},"fine":{"fill":23}},
    motion: {"joints":{"hook":0.57},"settled":{"hook":0.61}},
  },
  items: {
    cloth: `shoes,basic_shorts,basic_top,long_sleeve,trousers,jacket,contrast_v_neck,henley,pique_polo,oxford_shirt,pintuck_blouse,camp_shirt,western_shirt,breton,cable_sweater,rib_turtleneck,cardigan,hoodie,varsity_sweatshirt,track_top,athletic_jersey,blazer,peacoat,denim_jacket,bomber_jacket,field_jacket,biker_jacket,puffer_jacket,jeans,pleated_trousers,chinos,wide_leg_trousers,joggers,cargo_pants,bermuda_shorts,track_shorts,pencil_skirt,pleated_skirt,a_line_skirt,maxi_skirt,wrap_dress,shirt_dress,shift_dress,court_sneaker,runner,derby,penny_loafer,chelsea_boot,hiking_boot,high_top,block_heel,dinner_jacket,dinner_trousers,oxford_shoes,evening_pump
.031,.09,.12,.16,.18,0,.12,.15,.12,.25,.16,.19,.18,.14,.18,.16,.24,.22,.16,.17,.12,.034,.089,0,0,.072,0,0,.23,.21,.22,.24,.21,.25,.11,.1,.16,.24,.23,.31,.35,.32,.26,.041,.043,.033,.028,.042,.074,.052,.026,.022,.21,.022,.009
0,.1,0,.1,.1,0,.3,0,0,2.3,.2,2.3,0,.3,0,0,3.5,4.2,.2,.1,0,1,.7,0,0,5.2,0,0,7.5,7,6.8,8.9,.2,6.8,.1,0,0,0,0,.1,0,0,.1,.4,.1,.2,0,.2,.5,.1,.3,2.6,9.1,.3,.3
,,10,12,14,,,,,1.1,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,2,,
2,2,2,2,2,-8,4,4,4,10,4,6,4,2,4,4,6,6,4,4,4,2,-2,-6,-6,-4,-6,-6,2,2,2,2,2,2,2,2,2,2,2,2,4,6,6,2,2,2,2,2,2,2,2,4,4,2,2
23,1.3,3,3.7,2.5,-23,6.9,11,8.5,27,9.8,14,16,7.9,12,10,17,18,9.9,12,7.4,17,.7,-6.3,-14,1.2,-12,-13,17,13,12,10,10,17,8.3,7,4.3,4.3,9.3,11,24,17,11,31,27,30,17,26,40,32,19,9.6,16,17,6.4
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,
,1.6,4,5,3,-22,7.4,12,9.4,,11,15,18,,,12,,19,10,13,,19,4.9,,,,-11,,,,,,,,,,8.8,11,21,41,45,22,16,,,,,,,,,10,,,
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,
,65,17,20,70,34,22,38,26,72,34,38,47,30,42,35,50,63,35,38,22,120,86,67,54,77,61,59,110,94,88,87,84,97,76,72,64,66,76,97,67,52,31,86,47,92,43,85,72,62,45,100,100,50,26
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,`,
    hair: `short,bob,ponytail,braid,bun,long,buzz,textured_crop,fade,side_part,pixie,french_bob,wavy_bob,lob,shag,shoulder_layers,curtain_bangs,long_straight,long_waves,long_layers,half_up,long_fringe,afro,short_curls,twist_out,curly_bob,long_curls,locs,low_ponytail,chignon,pigtails,twin_braids,side_braid
.002,.051,.033,.023,.027,.21,.002,.003,.002,.002,.004,.054,.047,.062,.061,.069,.063,.22,.22,.17,.18,.21,.027,.011,.028,.13,.26,.12,.032,.025,.024,.018,.022
.1,.4,.3,.1,.2,.2,.1,.5,.1,.2,.4,.3,.2,.3,.2,.2,.2,.3,.2,0,0,0,0,0,0,.2,.2,.4,.1,0,.2,0,0
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,
2,4,4,4,2,4,2,2,2,2,4,4,4,4,4,4,4,4,4,4,4,4,2,2,2,4,4,4,4,2,4,4,4
2.2,24,13,11,14,17,2.2,2.2,2.2,2.2,3.2,18,15,18,20,19,22,17,17,17,18,18,6.8,6.1,6.8,16,30,12,13,14,16,14,11
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,
12,67,52,47,52,69,12,12,12,12,15,55,57,58,61,61,61,69,69,69,72,72,34,32,34,120,310,62,52,52,58,55,47
4,8,8,8,4,8,4,4,4,4,8,8,8,8,8,8,8,8,8,8,8,8,4,4,4,8,8,8,8,4,8,8,8
163,200,147,120,140,170,180,150,210,200,200,160,170,170,190,190,181,170,170,170,170,170,160,100,130,83,199,165,150,140,200,190,120
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,
320,330,210,150,200,256,360,290,410,400,410,270,270,270,320,310,300,260,260,260,280,250,190,106,140,98,210,200,210,200,280,230,150`,
    trim: `glasses,stud,collar,bracelet,watch,ring,round_wire,rectangle_acetate,cat_eye,aviator,browline,bold_acetate,rimless,glasses_chain,beanie,baseball_cap,fedora,sun_hat,headscarf,bucket_hat,flat_cap,headband,barrette,snap_clips,hair_pins,bandana,hoop_large,huggie,pearl_drop,ear_cuff,ear_climber,chain,pendant,locket,pearl_strand,choker,layered_chains,bar_necklace,tennis_bracelet,chain_bracelet,cuff_bracelet,beaded_bracelet,dress_watch,gmt_watch,saxon_watch,snow_dial_watch,mountain_dial_watch,digital_watch,steel_digital_watch,rugged_digital_watch,multisport_watch,running_watch,smart_watch,fitness_band,round_smart_watch,signet_ring,solitaire_ring,eternity_band,cocktail_ring,dome_ring,knit_scarf,neckerchief,belt,brooch,lapel_pin,crossbody_bag,messenger_bag,document_bag,backpack,earbuds_stem,earbuds_pro,earbuds_pebble,headphones_aluminum,headphones_vintage,headphones_travel,headphones_everyday,hearing_aid,hearing_aid_classic,cochlear_implant
.002,0,.001,.001,.001,0,.001,.002,.002,.002,.002,.002,.001,0,.007,.009,.013,.016,.008,.012,.009,0,0,0,0,.004,0,0,0,0,0,.001,0,.001,.001,.001,.001,0,0,0,0,0,.001,.001,.001,.001,.001,.001,.002,.002,.002,.002,.001,.001,.001,0,0,0,0,0,.028,.006,.011,0,0,.025,.071,.054,.099,0,0,0,.006,.005,.006,.005,0,0,0
.2,0,0,0,0,1.7,1.6,1.8,1.6,1.7,4.4,0,.6,1.3,.5,2.9,2.9,1,.5,2,.2,1.5,2.5,1.9,1.7,1.1,.6,2.3,.6,3.7,0,3.5,0,1.5,1.1,.3,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,10,14,14,12,.7,.6,2,.3,.5,0,0,.5,1.8,0
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,
5,4,6,4,24,2,6,5,5,6,6,5,7,6,4,14,6,6,2,8,4,2,4,4,2,4,4,6,4,2,8,2,4,4,6,4,2,2,4,2,2,6,21,38,26,26,26,16,18,16,12,12,8,8,8,4,4,4,6,2,4,4,12,4,4,12,10,12,18,8,10,12,12,14,14,12,12,16,14
40,4.1,34,19,13,12,43,40,40,44,41,40,36,36,20,18,23,22,8.2,18,11,14,11,12,15,28,11,14,14,21,37,100,50,51,57,48,48,41,68,16,13,30,44,24,16,21,13,5.5,9.6,6.4,18,13,2.7,2.3,2.3,17,16,44,34,16,28,15,41,20,11,26,34,54,52,1.5,1.6,1.4,8.9,17,16,16,1.3,2,2
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,
,,,,26,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,28,,28,,,18,16,16,10,10,10,,,,,,,,,,,,,,,,,,16,16,18,16,,,
,,,,26,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,42,32,38,24,19,21,35,34,27,11,8.9,8.9,,,,,,,,,,,,,,,4.1,4.3,3.7,24,32,29,29,3.6,5.8,4.8
,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,10,12,14,,,,,14,18,16
,,,,45,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,87,54,80,42,38,36,85,85,70,47,40,40,,,,,,,,,,,,,,,18,18,16,89,88,82,80,15,24,18`,
  },
};
