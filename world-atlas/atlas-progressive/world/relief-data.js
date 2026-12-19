import { childMapPoint, xy, sample, sampleBase, placeReliefPoint, } from "../engine/terrain-math.js";
const p = (a) => Array.from({ length: a.length / 2 }, (_, i) => [a[i * 2], a[i * 2 + 1]]);
const peaks = (a) => a.map(([x, y, h, r]) => ({ p: [x, y], h, r }));
const allLand = p([-300, -300, 1600, -300, 1600, 1300, -300, 1300]);
export const anuta = {
    id: "anuta-island",
    center: [520, 640],
    scale: 0.26,
    size: [215, 230],
    seed: 73,
    treeCount: 2100,
    forestStyle: "tropical",
    cliffs: [
        {
            line: p([
                306, 474, 357, 429, 431, 399, 480, 368, 533, 333, 563, 330, 617, 348,
                677, 344, 707, 354,
            ]),
            height: 11,
            inland: 19,
        },
    ],
    coast: [
        p([
            290, 520, 306, 474, 357, 429, 431, 399, 480, 368, 533, 333, 563, 330, 617,
            348, 677, 344, 707, 354, 718, 364, 716, 398, 741, 432, 750, 460, 751, 489,
            749, 525, 731, 589, 730, 632, 715, 687, 698, 747, 664, 816, 625, 872, 602,
            895, 568, 898, 533, 868, 554, 930, 525, 946, 478, 951, 457, 946, 433, 892,
            414, 864, 382, 854, 342, 847, 302, 819, 289, 786, 287, 756, 307, 720, 337,
            679, 335, 647, 327, 605, 312, 574,
        ]),
    ],
    woods: [
        p([
            381, 586, 411, 548, 455, 518, 510, 505, 559, 495, 616, 484, 663, 489, 689,
            515, 704, 573, 702, 627, 690, 667, 661, 709, 620, 751, 580, 784, 533, 784,
            475, 770, 428, 740, 398, 700, 392, 653,
        ]),
    ],
    lakes: [
        p([
            455, 582, 460, 546, 489, 525, 540, 506, 584, 490, 616, 498, 631, 532, 624,
            554, 596, 571, 562, 574, 532, 593, 516, 620, 483, 627, 462, 615,
        ]),
    ],
    rivers: [
        p([
            515, 621, 503, 654, 501, 683, 515, 723, 518, 753, 511, 785, 515, 828, 541,
            872, 567, 904,
        ]),
    ],
    mountains: [
        { p: [504, 427], h: 37, r: 116, crater: true },
        ...peaks([
            [418, 450, 21, 83],
            [563, 390, 30, 92],
            [630, 378, 30, 79],
            [670, 394, 23, 70],
            [575, 447, 25, 74],
        ]),
    ],
};
// Woodland boundary traced from the original GM drawing, including both banks
// of the narrow southwestern river and the wooded islands between its mouths.
const southwestRiverWoods = p([
    265, 741, 279, 747, 300, 760, 321, 775, 337, 790, 359, 804,
    379, 822, 385, 842, 387, 872, 387, 900, 393, 926, 395, 937,
    377, 940, 368, 934, 358, 923, 347, 913, 336, 916, 331, 930,
    328, 944, 315, 951, 309, 936, 307, 918, 298, 900, 288, 885,
    281, 869, 270, 861, 253, 858, 244, 846, 246, 830, 250, 812,
    250, 791, 248, 773, 251, 753,
]);
export const tanarius = {
    id: "tanarius",
    center: [690, 490],
    scale: 0.19,
    size: [254, 212],
    seed: 42,
    treeCount: 2650,
    coast: [
        p([
            161, 506, 175, 479, 194, 475, 210, 495, 215, 519, 242, 530, 267, 528, 271,
            478, 284, 450, 267, 417, 261, 379, 274, 345, 268, 306, 282, 272, 313, 249,
            343, 183, 340, 174, 363, 166, 386, 169, 413, 186, 449, 170, 463, 158, 497,
            174, 519, 164, 527, 136, 511, 125, 523, 96, 542, 69, 559, 68, 567, 88,
            558, 127, 551, 164, 557, 187, 574, 223, 597, 246, 624, 266, 620, 283, 657,
            307, 687, 295, 713, 257, 732, 229, 759, 199, 778, 167, 782, 140, 798, 113,
            795, 91, 779, 74, 781, 52, 796, 14, 817, 15, 835, 26, 861, 29, 880, 34,
            897, 31, 916, 47, 918, 83, 930, 115, 945, 122, 958, 149, 978, 120, 993,
            116, 1005, 134, 1023, 151, 1052, 190, 1057, 212, 1084, 226, 1101, 251,
            1122, 255, 1151, 273, 1170, 294, 1187, 311, 1206, 349, 1205, 386, 1209,
            427, 1220, 469, 1204, 491, 1205, 508, 1189, 532, 1175, 567, 1160, 576,
            1139, 598, 1118, 646, 1093, 671, 1080, 690, 1043, 713, 1028, 749, 1036,
            778, 1033, 798, 1009, 794, 997, 786, 962, 791, 931, 807, 890, 827, 882,
            827, 861, 807, 824, 804, 785, 833, 772, 852, 755, 825, 729, 812, 702, 809,
            657, 801, 627, 799, 607, 796, 581, 802, 544, 798, 516, 815, 507, 845, 496,
            867, 467, 885, 447, 908, 417, 914, 395, 937, 365, 940, 326, 953, 306, 955,
            286, 944, 270, 922, 274, 898, 291, 880, 268, 873, 252, 904, 231, 914, 222,
            898, 219, 850, 213, 822, 193, 784, 182, 751, 186, 711, 204, 678, 202, 651,
            214, 618, 202, 593, 190, 568, 169, 536,
        ]),
        p([
            997, 862, 1023, 866, 1062, 852, 1091, 811, 1116, 814, 1136, 827, 1160,
            855, 1174, 894, 1164, 930, 1143, 949, 1140, 977, 1105, 983, 1070, 965,
            1044, 946, 1029, 935, 1008, 919, 1012, 888, 997, 878,
        ]),
        p([233, 490, 237, 479, 248, 474, 254, 481, 251, 493, 240, 500, 232, 496]),
        p([180, 963, 187, 952, 205, 947, 218, 951, 229, 958, 228, 971, 216, 979, 204, 974, 192, 979, 178, 970]),
    ],
    woods: [
        p([
            285, 390, 292, 332, 345, 255, 409, 228, 477, 207, 491, 242, 452, 307, 400,
            352, 344, 419, 313, 433,
        ]),
        p([
            960, 169, 1015, 174, 1062, 215, 1112, 258, 1160, 303, 1187, 348, 1180,
            460, 1175, 520, 1142, 592, 1080, 678, 1025, 727, 967, 777, 901, 789, 903,
            753, 972, 693, 1032, 628, 1082, 538, 1117, 474, 1111, 384, 1063, 310,
            1000, 269,
        ]),
        p([
            425, 778, 441, 721, 437, 662, 508, 674, 563, 628, 626, 591, 675, 575, 668,
            625, 635, 672, 627, 708, 576, 738, 532, 746, 472, 787,
        ]),
        southwestRiverWoods,
    ],
    // Blue ink traced directly from the continent-scale GM drawing (1280x983).
    // The western linked lakes, south delta and two eastern outlets are distinct.
    preserveWaterways: true,
    // Source ink is only ~4–6 pixels across. Use narrower distributaries
    // where it divides at the coast rather than a single broad water gap.
    riverWidth: 0.38,
    riverBankWidth: 0.22,
    lakeBankWidth: 0.75,
    // The two small eastern lakes occupy valleys between the mountains and
    // coastal woods. Keep the traced shores; grade the surrounding basins.
    lakeBasins: [{ index: 0, width: 11 }, { index: 7, width: 12 }],
    lakeRefinement: [0, 7],
    riverWidths: [0.38, 0.36, 0.36, 0.40, 0.16, 0.16, 0.18, 0.15, 0.17],
    preserveWoodlands: [southwestRiverWoods],
    lakes: [
        p([955, 204, 963, 200, 971, 214, 981, 232, 1001, 239, 1012, 248, 1020, 265, 1019, 277, 1009, 283, 996, 276, 984, 270, 970, 252, 961, 235]),
        p([269, 580, 283, 565, 295, 565, 300, 574, 300, 586, 291, 595, 275, 605, 266, 600, 264, 590]),
        p([312, 617, 317, 601, 331, 590, 343, 586, 352, 595, 369, 594, 384, 599, 389, 608, 381, 618, 362, 623, 340, 621, 324, 630]),
        p([436, 514, 443, 497, 450, 503, 451, 524, 449, 547, 459, 568, 455, 582, 447, 588, 437, 585, 430, 576, 439, 566, 441, 546]),
        p([310, 733, 320, 724, 336, 723, 344, 729, 356, 727, 365, 733, 369, 746, 356, 754, 345, 748, 328, 746, 314, 741]),
        p([378, 743, 383, 726, 394, 717, 410, 712, 418, 707, 424, 714, 419, 729, 405, 743, 394, 754, 383, 752]),
        p([417, 855, 425, 844, 431, 832, 444, 828, 450, 834, 446, 846, 438, 856, 429, 864, 421, 863]),
        p([997, 686, 1003, 671, 1015, 659, 1021, 647, 1036, 632, 1051, 625, 1051, 633, 1041, 647, 1031, 655, 1029, 668, 1017, 682, 1008, 691, 1000, 691]),
    ],
    rivers: [
        p([1005, 246, 1019, 232, 1038, 220, 1058, 207]),
        p([1027, 655, 1039, 673, 1055, 687, 1071, 698]),
        p([325, 620, 317, 631, 311, 643, 311, 655, 314, 667, 319, 681, 322, 695, 325, 710, 325, 727]),
        p([340, 742, 336, 751, 335, 762, 338, 777, 345, 795, 350, 813, 351, 830, 349, 851, 348, 874, 346, 895, 347, 908, 348, 915]),
        // Braided mouth: four smaller channels converge into the upstream trunk.
        p([347, 906, 343, 917, 337, 928, 330, 939, 325, 950]),
        p([348, 914, 344, 925, 341, 937, 338, 949]),
        p([349, 919, 354, 929, 358, 939, 361, 947]),
        p([348, 915, 352, 922, 358, 930, 365, 936, 373, 944]),
        p([348, 915, 349, 926, 350, 937, 350, 949]),
    ],
    mountains: peaks([
        [501, 241, 23, 100],
        [462, 291, 26, 105],
        [411, 343, 19, 95],
        [366, 405, 19, 94],
        [537, 280, 27, 102],
        [525, 365, 17, 102],
        [622, 352, 23, 97],
        [684, 345, 28, 100],
        [775, 324, 23, 87],
        [886, 148, 34, 95],
        [919, 215, 29, 95],
        [966, 278, 27, 97],
        [1024, 319, 25, 105],
        [1065, 374, 25, 95],
        [1084, 451, 21, 87],
        [1076, 528, 30, 102],
        [1034, 583, 28, 100],
        [992, 639, 25, 99],
        [925, 682, 25, 95],
        [870, 720, 22, 94],
        [737, 533, 29, 87],
        [681, 527, 23, 94],
        [630, 552, 33, 100],
        [555, 593, 26, 98],
        [503, 636, 25, 95],
        [399, 657, 26, 90],
        [337, 674, 19, 87],
        [292, 701, 16, 75],
        [1088, 890, 22, 78],
    ]),
};
const rot = (a) => p(a).map(([x, y]) => [y, 1280 - x]);
const islandShapes = [
    [
        431, 306, 451, 279, 474, 274, 490, 268, 521, 252, 546, 270, 572, 292, 600,
        346, 604, 374, 575, 389, 539, 381, 499, 358, 464, 338,
    ],
    [646, 280, 657, 275, 676, 286, 686, 306, 677, 314, 658, 302],
    [
        722, 353, 743, 350, 779, 365, 809, 384, 825, 414, 816, 441, 788, 437, 751,
        422, 720, 392,
    ],
    [544, 456, 565, 450, 585, 442, 602, 461, 603, 487, 582, 490, 556, 479],
    [761, 521, 773, 510, 792, 512, 812, 526, 802, 538, 779, 540],
    [843, 563, 858, 554, 876, 557, 887, 579, 872, 587, 852, 583],
    [
        911, 508, 930, 492, 952, 502, 971, 513, 994, 552, 985, 569, 960, 575, 944,
        557,
    ],
    [917, 620, 930, 617, 942, 632, 951, 655, 935, 660, 921, 649],
    [989, 657, 1003, 651, 1024, 668, 1050, 692, 1049, 709, 1034, 718, 1005, 697],
    [971, 735, 986, 734, 1000, 750, 1007, 770, 993, 778, 976, 766],
    [858, 349, 870, 346, 878, 365, 869, 370],
    [927, 407, 946, 411, 958, 426, 940, 426],
];
// The detailed island is registered to the visually identified large island on the
// rotated DM archipelago drawing. Uniform scale preserves its coastline and orientation.
const archipelagoBase = { center: [470, 620], scale: 0.25 };
const anutaParentMapPoint = [321, 754];
export const anutaPlacement = {
    source: anuta,
    origin: [
        (anutaParentMapPoint[0] - archipelagoBase.center[0]) *
            archipelagoBase.scale,
        (anutaParentMapPoint[1] - archipelagoBase.center[1]) *
            archipelagoBase.scale,
    ],
    scale: (0.28 * archipelagoBase.scale) / anuta.scale,
};
export const archipelago = {
    id: "anuta-archipelago",
    ...archipelagoBase,
    size: [235, 260],
    seed: 12,
    treeCount: 600,
    coast: [
        ...anuta.coast.map((poly) => poly.map((point) => childMapPoint(archipelagoBase, anutaPlacement, point))),
        ...islandShapes.slice(1).map(rot),
    ],
    // The child forest is rendered from the child source, not the coarse scatter.
    woods: islandShapes.slice(1).map(rot),
    children: [anutaPlacement],
    reefs: [
        [
            171, 310, 186, 270, 236, 240, 325, 218, 399, 210, 415, 220, 379, 237, 339,
            241, 321, 278, 315, 341, 330, 389, 372, 421, 359, 432, 278, 438, 227, 421,
            194, 390,
        ],
        [
            741, 162, 767, 160, 798, 168, 825, 173, 844, 186, 879, 183, 907, 211, 947,
            240, 994, 247, 1018, 278, 1037, 325, 1037, 361, 1026, 392, 1002, 397, 969,
            376, 935, 343, 899, 318, 864, 308, 810, 326, 785, 324, 765, 306, 764, 272,
            770, 235,
        ],
        [
            658, 344, 684, 351, 693, 385, 693, 428, 706, 470, 727, 529, 721, 575, 704,
            590, 672, 596, 644, 583, 618, 564, 615, 538, 628, 493, 627, 457, 612, 410,
            628, 375,
        ],
        [
            360, 558, 383, 537, 415, 530, 443, 544, 488, 579, 532, 621, 588, 663, 646,
            688, 680, 699, 727, 699, 772, 699, 817, 701, 857, 717, 889, 742, 894, 760,
            870, 772, 824, 766, 745, 751, 696, 742, 667, 750, 613, 736, 563, 729, 523,
            716, 470, 703, 433, 683, 404, 648, 378, 607,
        ],
    ].map(rot),
    mountains: islandShapes
        .slice(1)
        .filter((a) => a.length > 12)
        .map((a) => {
        const pts = rot(a);
        return {
            p: [
                pts.reduce((v, t) => v + t[0], 0) / pts.length,
                pts.reduce((v, t) => v + t[1], 0) / pts.length,
            ],
            h: 8,
            r: 35,
        };
    }),
};
export const golden = {
    id: "golden-coast",
    center: [640, 488],
    scale: 0.19,
    size: [243, 185],
    seed: 91,
    treeCount: 1050,
    geology: "golden",
    cliffs: [
        {
            line: p([
                653, 197, 636, 248, 614, 302, 574, 345, 513, 396, 442, 433, 403, 461,
                365, 530, 337, 599, 311, 656, 303, 735, 302, 781, 326, 832,
            ]),
            height: 14,
            inland: 24,
        },
        { line: p([530, -100, 570, 69, 605, 95]), height: 10, inland: 18 },
    ],
    coast: [
        p([
            530, -150, 570, 69, 635, 107, 663, 137, 653, 197, 636, 248, 614, 302, 574,
            345, 513, 396, 442, 433, 403, 461, 365, 530, 337, 599, 311, 656, 303, 735,
            302, 781, 326, 832, 371, 878, 408, 922, 414, 1010, 414, 1200, 1500, 1200,
            1500, -150,
        ]),
        p([8, 912, 35, 884, 49, 902, 66, 933, 60, 960, 38, 977, 20, 965]),
    ],
    woods: [
        p([530, 392, 647, 272, 731, 309, 721, 407, 679, 496, 572, 519, 488, 491]),
        p([694, 729, 791, 695, 891, 724, 920, 870, 813, 947, 729, 880]),
    ],
    mountains: peaks([
        [1010, 77, 23, 112],
        [1127, 80, 25, 103],
        [995, 229, 29, 110],
        [1047, 265, 23, 100],
        [1242, 218, 31, 117],
        [1140, 316, 27, 106],
        [1041, 422, 28, 96],
        [1081, 471, 35, 117],
        [1219, 424, 33, 129],
        [934, 544, 24, 105],
        [628, 811, 20, 105],
        [719, 789, 23, 110],
    ]),
};
/** Original map marks establish locations. The supplied perspective clarifies the
 eastern outline as woodland, and shows several lake outflows, not a second lake. */
export const plains = {
    id: "central-plains",
    center: [640, 490],
    scale: 0.185,
    size: [237, 181],
    seed: 28,
    treeCount: 2350,
    coast: [allLand],
    baseHeight: 1.85,
    riverWidth: 0.72,
    riverBankWidth: 0.46,
    riverValley: { width: 15, bankHeight: 0.25 },
    woods: [
        p([
            721, 278, 760, 252, 818, 247, 860, 263, 893, 303, 901, 345, 951, 368,
            1010, 380, 1069, 369, 1097, 381, 1152, 350, 1178, 374, 1171, 420, 1139,
            465, 1080, 486, 1000, 500, 960, 497, 918, 476, 871, 441, 817, 425, 762,
            402, 743, 358,
        ]),
        p([
            10, 800, 93, 820, 199, 831, 275, 853, 332, 841, 401, 828, 460, 815, 520,
            845, 608, 875, 633, 953, 573, 980, 0, 980,
        ]),
        p([
            1050, 805, 1091, 770, 1180, 783, 1230, 836, 1280, 867, 1280, 980, 1071,
            980, 1041, 926,
        ]),
        p([
            335, 590, 366, 591, 395, 617, 429, 601, 458, 627, 452, 660, 408, 691, 378,
            680, 347, 654,
        ]),
        p([155, 630, 190, 608, 230, 623, 251, 650, 214, 674, 173, 655]),
        p([844, 561, 883, 552, 918, 585, 902, 623, 859, 615, 832, 590]),
        p([535, 675, 556, 663, 580, 678, 586, 705, 558, 713, 537, 695]),
        p([714, 823, 750, 798, 780, 805, 800, 842, 767, 861, 733, 851]),
        p([909, 752, 945, 734, 980, 748, 995, 776, 953, 790, 918, 781]),
        p([
            1100, 256, 1131, 236, 1180, 241, 1218, 266, 1250, 283, 1220, 322, 1169,
            306,
        ]),
        p([482, 190, 500, 173, 547, 196, 556, 222, 521, 237, 491, 222]),
        p([240, 290, 280, 271, 312, 279, 329, 310, 298, 332, 258, 323]),
    ],
    lakes: [
        p([
            140, 500, 169, 460, 248, 417, 327, 366, 404, 343, 451, 350, 502, 313, 547,
            309, 560, 337, 538, 399, 496, 436, 445, 457, 401, 516, 351, 536, 274, 539,
            210, 543, 162, 535,
        ]),
    ],
    rivers: [
        p([
            425, 466, 462, 515, 508, 548, 566, 569, 589, 598, 610, 632, 610, 667, 629,
            709, 611, 752, 634, 799, 663, 827, 649, 877, 630, 920, 628, 1000,
        ]),
        p([505, 423, 510, 450, 528, 477, 531, 505, 552, 549, 566, 569]),
        p([467, 446, 481, 468, 499, 480, 505, 509, 523, 541, 566, 569]),
        p([392, 508, 412, 525, 447, 529, 480, 544, 508, 548]),
    ],
    mountains: peaks([
        [155, 70, 31, 143],
        [362, 92, 26, 141],
        [525, 69, 35, 125],
        [718, 77, 29, 120],
        [924, 52, 32, 142],
        [1129, 123, 29, 137],
        [1026, 247, 26, 132],
        [1193, 863, 10, 120],
        [1071, 891, 8, 106],
        [267, 927, 7, 103],
        [460, 922, 8, 106],
    ]),
};
export const milltown = {
    id: "milltown",
    center: [0, 0],
    scale: 1,
    size: [156, 164],
    seed: 116,
    treeCount: 410,
    coast: [p([-500, -500, 500, -500, 500, 500, -500, 500])],
    baseHeight: 1.5,
    riverWidth: 5.5,
    rivers: [
        p([
            -31, -95, -32, -70, -23, -49, -29, -23, -25, 0, -22, 21, -27, 43, -15, 65,
            8, 90, 20, 110,
        ]),
    ],
    woods: [
        p([-78, -82, -43, -82, -41, -39, -48, -20, -61, -17, -69, -40]),
        p([-78, 25, -62, 24, -48, 49, -47, 82, -78, 82]),
        p([51, -82, 78, -82, 78, -50, 56, -54]),
        p([42, 53, 78, 49, 78, 82, 45, 82]),
    ],
};
export const port = {
    id: "port-la-fureh",
    center: [520, 675],
    scale: 0.16,
    size: [168, 218],
    seed: 33,
    treeCount: 250,
    coast: [
        p([
            1030, -50, 1030, 1340, -70, 1340, 12, 1290, 63, 1180, 82, 1090, 110, 1019,
            165, 964, 237, 944, 310, 958, 380, 990, 449, 1008, 551, 1000, 628, 970,
            703, 913, 750, 864, 788, 794, 812, 733, 811, 680, 786, 652, 765, 612, 799,
            554, 851, 506, 885, 442, 944, 386, 980, 313, 1000, 230,
        ]),
        p([
            0, 344, 9, 248, 39, 122, 100, 81, 201, 47, 316, 25, 365, 22, 379, 33, 293,
            72, 230, 104, 160, 170, 70, 251,
        ]),
        p([
            316, 455, 343, 430, 392, 424, 440, 445, 458, 478, 482, 527, 497, 559, 490,
            581, 447, 600, 399, 596, 355, 573, 330, 534, 318, 500,
        ]),
        p([
            238, 945, 194, 804, 180, 729, 190, 673, 235, 630, 274, 642, 294, 652, 280,
            680, 247, 711, 252, 762, 271, 832, 299, 950,
        ]),
    ],
    woods: [
        p([
            4, 1260, 52, 1070, 109, 1020, 177, 969, 225, 967, 187, 1047, 121, 1209,
            52, 1285,
        ]),
        p([23, 249, 49, 120, 101, 81, 220, 46, 315, 28, 219, 101, 133, 190]),
    ],
};
export const matangi = {
    id: "matangi-bay",
    center: [500, 535],
    scale: 0.16,
    size: [169, 176],
    seed: 53,
    treeCount: 150,
    coast: [
        p([
            -50, -50, 1050, -50, 1050, 1007, 975, 1005, 945, 1001, 874, 990, 842, 979,
            807, 937, 773, 895, 739, 863, 727, 835, 724, 797, 710, 761, 669, 733, 631,
            710, 565, 703, 487, 714, 435, 733, 379, 779, 335, 831, 282, 853, 217, 909,
            129, 975, 85, 987, -50, 1067,
        ]),
    ],
    woods: [],
};
// Map registration anchors are visually estimated from the original campaign drawings.
// A regional crop contributes both land and water, smoothly joining the overview at its edges.
function register(parent, source, parentPoint, childPoint, pixelRatio, yaw = 0, elevation = 0, feather = 0.13) {
    const [x, , z] = xy(parent, parentPoint);
    const placement = {
        source,
        origin: [0, 0],
        scale: (pixelRatio * parent.scale) / source.scale,
        yaw,
        elevation,
        mode: "patch",
        feather,
    };
    const [dx, , dz] = placeReliefPoint(placement, xy(source, childPoint));
    return { ...placement, origin: [x - dx, z - dz] };
}
// Keep the harbor anchored to the western Matangi pin. The local drawing depicts
// its harbor opening south, so the illustrative inset is rotated westward to meet
// the island shoreline. This is a visual registration, not a surveyed bearing.
export const matangiPlacement = register(anuta, matangi, [317, 654], [500, 865], 0.085, -Math.PI / 2, 0, 0.18);
anuta.children = [matangiPlacement];
// The same exact Kiltera exterior is used on the Golden Coast and Tanarius.
// Its authored streets are on a flat city pad; no additional city is generated.
export const kilteraSite = {
    id: "kiltera",
    center: [480, 490],
    scale: 0.19,
    size: [210, 210],
    seed: 43,
    treeCount: 0,
    coast: [allLand],
    flatHeight: -0.12,
};
const [kx, , kz] = xy(golden, [480, 558]);
const cityDatum = Math.max(1, sample(golden, kx, kz).y);
export const kilteraPlacement = register(golden, kilteraSite, [480, 558], [480, 490], 0.12, 0, cityDatum, 0.3);
// Keep the city core level, with a radial grade into the actual cliff plateau.
golden.grading = [
    {
        center: [480, 558],
        radius: 8.9,
        blend: 11,
        height: cityDatum - 0.12 * kilteraPlacement.scale,
    },
    // Harbors need a gentle waterfront approach; retain the dramatic cliffs between them.
    { center: [422, 931], radius: 10.5, blend: 18, height: 0.85 },
    { center: [664, 108], radius: 5.0, blend: 11, height: 1.15 },
];
kilteraSite.inheritedGround = (x, z) => {
    const [gx, , gz] = placeReliefPoint(kilteraPlacement, [x, 0, z]);
    const b = sampleBase(golden, gx, gz);
    return {
        ...b,
        y: (b.y - cityDatum) / kilteraPlacement.scale,
        shore: b.shore / kilteraPlacement.scale,
        visualAltitude: b.y,
        visualShore: b.shore,
        sourceId: kilteraSite.id,
    };
};
export const portPlacement = register(golden, port, [422, 931], [650, 955], 0.1, 0, 0, 0.16);
golden.children = [kilteraPlacement, portPlacement];
// The continent sketch is not georeferenced. Align the Golden Coast by its
// western shoreline and the Plains by their established continental map pin;
// exact relative distances are not established.
export const goldenPlacement = register(tanarius, golden, [198, 695], [365, 530], 0.29, 0, 0, 0.16);
// Keep the offshore lighthouse within the unfeathered crop and preserve its
// full island. Extend only towards water / south, not into the Plains patch.
goldenPlacement.padding = [32, 0, 0, 28];
export const plainsPlacement = register(tanarius, plains, [659, 469], [640, 490], 0.28, 0, 0, 0.16);
// Milltown is a reference-inspired town layout, not a surveyed plan. Its river is
// registered to the regional river and the map's settlement marker to the east bank.
export const milltownPlacement = register(plains, milltown, [651, 751], [26, 0], 0.7, 0, 0, 0.2);
// Milltown is a zoom into the same regional ground, including the same river centerline.
// A city model is not a replacement heightfield or a rectangular raised/depressed tile.
const millRiverRegional = milltown.rivers[0].map((q) => childMapPoint(plains, milltownPlacement, q));
plains.rivers[0] = [
    ...p([425, 466, 462, 515, 508, 548, 566, 569, 589, 598, 610, 632, 610, 667]),
    ...millRiverRegional,
    ...p([663, 849, 649, 877, 630, 920, 628, 1000]),
];
// The central town is a clearance in surrounding woodland, not a forest tile.
function rotatedPlot(spec, center, w, d, angle = 0, margin = 1) {
    return [
        [-w / 2 - margin, -d / 2 - margin],
        [w / 2 + margin, -d / 2 - margin],
        [w / 2 + margin, d / 2 + margin],
        [-w / 2 - margin, d / 2 + margin],
    ].map(([u, v]) => [
        center[0] + (u * Math.cos(angle) + v * Math.sin(angle)) / spec.scale,
        center[1] + (-u * Math.sin(angle) + v * Math.cos(angle)) / spec.scale,
    ]);
}
export const plainsFarms = [
    { center: [797, 462], w: 25, d: 13, angle: 0.1 },
    { center: [825, 493], w: 18, d: 8, angle: 0.13 },
    { center: [495, 790], w: 15, d: 9, angle: -0.1 },
    { center: [466, 767], w: 9, d: 7, angle: 0.13 },
    { center: [993, 920], w: 15, d: 9, angle: -0.16 },
    { center: [1030, 913], w: 9, d: 8, angle: 0.05, kind: "vegetable" },
];
export const goldenFarms = [
    { center: [619, 523], w: 14, d: 8, angle: -0.2 },
    { center: [652, 511], w: 11, d: 8, angle: -0.2, kind: "vegetable" },
    { center: [376, 731], w: 11, d: 12, angle: 0.33 },
    { center: [410, 740], w: 10, d: 7, angle: 0.22 },
    { center: [572, 695], w: 10, d: 8, angle: -0.3 },
    { center: [724, 909], w: 13, d: 8, angle: 0.17 },
    { center: [710, 175], w: 10, d: 6, angle: 0.1 },
    { center: [650, 373], w: 10, d: 6, angle: 0.14 },
];
export const milltownFarms = [
    { center: [55, -73], w: 23, d: 10, angle: 0.07 },
    { center: [69, 58], w: 10, d: 24, angle: 0.1, kind: "vegetable" },
    { center: [48, 76], w: 24, d: 10, angle: 0.08 },
    { center: [-62, 43], w: 18, d: 15, angle: -0.15 },
    { center: [37, 76], w: 8, d: 9, angle: 0.08, kind: "vegetable" },
];
const clearPlots = (s, plots) => plots.map((f) => rotatedPlot(s, f.center, f.w, f.d, f.angle));
golden.clearings = [
    ...clearPlots(golden, goldenFarms),
    rotatedPlot(golden, [480, 558], 19, 19, 0),
];
plains.clearings = [
    p([599, 699, 690, 699, 712, 809, 592, 809, 585, 767]), // settlement and Tent Town
    ...clearPlots(plains, plainsFarms),
    ...milltownFarms.map((f) => rotatedPlot(milltown, f.center, f.w, f.d, f.angle).map((q) => childMapPoint(plains, milltownPlacement, q))),
    rotatedPlot(plains, [1086, 296], 15, 11, 0.12),
];
milltown.inheritedGround = (x, z) => {
    const [px0, , pz0] = placeReliefPoint(milltownPlacement, [x, 0, z]);
    const base = sampleBase(plains, px0, pz0);
    // Same elevation after scaling, from the regional survey; preserve vegetation and water.
    return {
        ...base,
        y: base.y / milltownPlacement.scale,
        shore: base.shore / milltownPlacement.scale,
        visualAltitude: base.y,
        visualShore: base.shore,
        sourceId: milltown.id,
    };
};
plains.children = [milltownPlacement];
tanarius.children = [goldenPlacement, plainsPlacement];

// The regional map shows the river leaving its southern edge. The GM has not
// supplied a downstream route, so continue it through an illustrative valley
// toward the southern coast without implying surveyed geography.
const plainsRiverExit = plains.rivers[0].slice(-4).map(point => childMapPoint(tanarius, plainsPlacement, point));
const plainsRiverContinuation = [
    ...plainsRiverExit,
    [654, 637], [660, 663], [678, 694], [674, 727], [663, 757], [664, 789], [665, 830],
];
tanarius.rivers.push(plainsRiverContinuation);
tanarius.riverWidths.push(plains.riverWidth * plainsPlacement.scale);
tanarius.regionalRiverValleys = [{ line: plainsRiverContinuation, width: 9, bankHeight: 0.25 }];
tanarius.regionalTransitions = [{ placement: plainsPlacement, width: 17, preserveNorth: true }];

export const reliefs = Object.fromEntries([anuta, tanarius, archipelago, golden, plains, port, matangi, milltown].map((s) => [s.id, s]));
//# sourceMappingURL=relief-data.js.map