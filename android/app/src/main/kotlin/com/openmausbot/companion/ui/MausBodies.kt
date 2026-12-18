package com.openmausbot.companion.ui

/**
 * The mascot bodies a bot can wear — the Android half of the same solve that bakes
 * `shared/mascot-bodies.ts` and `ios/Sources/CompanionCore/MausBodies.swift`.
 *
 * GENERATED FILE — do not hand-edit. Run `pnpm gen:bodies` to rebuild it from
 * `scripts/gen-mascot-bodies.ts`, which solves each face placement against the real
 * expression geometry and verifies that nothing clips. One solve, three writers, so the
 * three renderers cannot drift apart the way desktop's 0.74 and iOS's 0.84 already did once.
 *
 * Plain Kotlin, no Compose: [MausSilhouette] parses the path and caches the result per
 * body. The fit is numbers, not an SVG transform string. The bounds are the tight bounds
 * of the fitted outline: Android's native path bounds are the cubic control hull, which is
 * wider than the drawn shape, and the gradient's corners have to sit on the shape.
 *
 * Path data is absolute `M`, `C`, `Z` only, with newlines as separators.
 */
internal object MausBodies {
    data class Body(
        val id: String,
        val name: String,
        val path: String,
        val fitScale: Float,
        val fitTx: Float,
        val fitTy: Float,
        val left: Float,
        val top: Float,
        val right: Float,
        val bottom: Float,
        val anchorX: Float,
        val anchorY: Float,
        val anchorScale: Float,
    )

    /** Every selectable body id, in the order the picker shows them. */
    val order: List<String> = listOf("cursor", "blob", "circle", "squircle", "capsule", "drop", "shield", "hexagon", "diamond", "star")

    /** The shipped mascot, and the fallback for any unrecognised value. */
    const val DEFAULT_ID: String = "cursor"

    val all: Map<String, Body> = mapOf(
        "cursor" to Body(
            id = "cursor",
            name = "Cursor",
            path =
                """
                M0 0 C1.12815992 0.94880479 2.25705591 1.89673511 3.38671875 2.84375 C5.57657936 4.68528228
                7.75793952 6.53624249 9.93359375 8.39453125 C13.5602214 11.48647103 17.25022962 14.49819427
                20.9453125 17.5078125 C25.41301487 21.15281776 29.86103386 24.8215994 34.31054688 28.48876953
                C38.00933931 31.5370903 41.70951059 34.58367973 45.4140625 37.625 C52.50037463 43.44570076
                59.55669812 49.29508834 66.54003906 55.23901367 C70.43289872 58.54377434 74.40406577 61.73568847
                78.40625 64.90625 C82.05401433 67.85083084 85.6145398 70.89451533 89.18359375 73.93359375
                C92.41424312 76.67774533 95.67698054 79.36747809 99 82 C103.47931906 85.54855146 107.83340036
                89.22936876 112.18359375 92.93359375 C115.41424312 95.67774533 118.67698054 98.36747809 122 101
                C125.9014198 104.09073517 129.71091352 107.27378506 133.5 110.5 C137.99002543 114.32092614
                142.53350963 118.0537239 147.15234375 121.71875 C156.74255328 129.40144186 166.1812645 137.27326897
                175.53833008 145.23754883 C179.4317456 148.54281661 183.40347641 151.73522157 187.40625 154.90625
                C191.05401433 157.85083084 194.6145398 160.89451533 198.18359375 163.93359375 C201.41424312
                166.67774533 204.67698054 169.36747809 208 172 C236.43637507 194.63776677 236.43637507 194.63776677
                238.27050781 209.13867188 C239.19944445 221.27193361 237.57124038 231.13444436 230 241 C223.66050278
                247.82715086 215.75482398 254.47140646 206.04764748 255.13307858 C205.3615811 255.13693349
                204.67551472 255.1407884 203.96865845 255.14476013 C203.17563324 255.15165863 202.38260803
                255.15855713 201.56555176 255.16566467 C200.27360901 255.16958473 200.27360901 255.16958473
                198.95556641 255.17358398 C198.04112762 255.180271 197.12668884 255.18695801 196.18453979
                255.19384766 C194.19843498 255.20789156 192.21231409 255.21978771 190.22618484 255.22979546
                C187.07149762 255.24625057 183.91692738 255.26949556 180.76229858 255.29469299 C171.79227585
                255.36530712 162.82220292 255.42526708 153.85205078 255.47680664 C148.36195434 255.5088283
                142.87198905 255.55017011 137.38199997 255.59700203 C135.30028042 255.61289593 133.21853066
                255.62527474 131.13676834 255.63390923 C104.46972494 255.74602279 80.75351522 259.19455182
                60.52978516 278.41845703 C55.75259196 283.35727885 51.81217213 289.04473423 47.77441406 294.5859375
                C44.62107661 298.87600364 41.36381878 303.08685058 38.125 307.3125 C32.82026548 314.26649347
                27.55386673 321.24815866 22.3125 328.25 C21.07690581 329.89589556 19.84122979 331.5417297
                18.60546875 333.1875 C16.22002164 336.36552908 13.84996009 339.55428087 11.48828125 342.75
                C3.0450311 354.10095576 -5.25712203 365.22607871 -20 368 C-33.42903027 368.85957067 -44.2929604
                367.90032788 -55 358.9140625 C-63.51513963 350.76480778 -67.79688328 340.99527428 -68.37686157
                329.29350281 C-68.43541887 328.1487851 -68.49397617 327.00406738 -68.55430794 325.82466125
                C-68.61453573 324.57243271 -68.67476353 323.32020416 -68.73681641 322.0300293 C-68.80423726
                320.68369989 -68.87198477 319.33738681 -68.94003105 317.99108887 C-69.12569162 314.29881586
                -69.30666938 310.60632592 -69.48688698 306.91378379 C-69.68142908 302.94481208 -69.88036562
                298.97606035 -70.07873535 295.00727844 C-70.55465828 285.46711948 -71.02377004 275.92663022
                -71.49235249 266.3861084 C-71.71278092 261.90166682 -71.93398876 257.41726373 -72.1552124
                252.93286133 C-72.22122149 251.59460763 -72.22122149 251.59460763 -72.28856409 250.2293185
                C-72.37783973 248.41936974 -72.46711776 246.6094211 -72.55639815 244.79947257 C-72.7821203
                240.22326204 -73.00777832 235.64704836 -73.23336792 231.0708313 C-73.2783997 230.15734865
                -73.32343148 229.24386601 -73.36982787 228.30270207 C-73.64581049 222.70253299 -73.92113412
                217.10233189 -74.19602597 211.50210917 C-75.35713101 187.85146938 -76.54638525 164.20245932
                -77.76320994 140.55462319 C-78.3174362 129.77404232 -78.86176258 118.9929594 -79.40472984
                108.2118063 C-79.83986282 99.58021501 -80.28322749 90.94912395 -80.73695588 82.31848997
                C-81.04621068 76.42094211 -81.34513355 70.52292566 -81.63612723 64.62444884 C-81.8031421 61.24551841
                -81.97612174 57.86718776 -82.15861511 54.48903847 C-84.29931862 14.73242483 -84.29931862 14.73242483
                -72.03125 -1.625 C-50.89854752 -24.96559677 -21.34867451 -18.24899383 0 0 Z
                """,
            fitScale = 0.593918f,
            fitTx = 68.1612f,
            fitTy = 9.8302f,
            left = 18.7298f,
            top = 0f,
            right = 209.8112f,
            bottom = 228.541f,
            anchorX = 85.54f,
            anchorY = 106.35f,
            anchorScale = 0.791f,
        ),
        "blob" to Body(
            id = "blob",
            name = "Blob",
            path =
                """
                M198.91052 113.12915C198.30169 121.88191 196.37668 130.37605 193.1355 138.61157C189.89431 146.84709
                185.49332 154.4026 179.93252 161.27809C174.37172 168.15358 167.99976 174.1053 160.81663
                179.13325C153.6335 184.1612 145.98678 188.22176 137.87645 191.31491C129.76613 194.40806 121.42581
                196.55178 112.85548 197.74609C104.28516 198.94039 95.66469 199.12755 86.99407 198.30758C78.32344
                197.4876 69.86713 195.54477 61.62513 192.47909C53.38313 189.41341 45.74309 185.20915 38.70501
                179.86633C31.66693 174.52351 25.60941 168.25632 20.53243 161.06476C15.45546 153.87319 11.54067
                146.15559 8.78808 137.91195C6.03549 129.66831 4.37316 121.28874 3.80109 112.77325C3.22902 104.25775
                3.5616 95.83136 4.79882 87.49409C6.03604 79.15682 8.08364 70.99969 10.94163 63.0227C13.79962
                55.04571 17.53174 47.38891 22.13799 40.0523C26.74425 32.71568 32.30193 26.0276 38.81103
                19.98806C45.32014 13.94852 52.65266 9.00619 60.80862 5.16109C68.96458 1.31599 77.53546 -1.10241
                86.52128 -2.09412C95.50709 -3.08583 104.37427 -2.64309 113.12282 -0.76589C121.87137 1.11131
                130.09712 4.12751 137.80007 8.28271C145.50302 12.43791 152.53652 17.35515 158.90058
                23.03443C165.26463 28.7137 170.969 34.91856 176.01368 41.649C181.05836 48.37944 185.3953 55.56843
                189.02451 63.21597C192.65372 70.86352 195.3609 78.90607 197.14605 87.34364C198.93119 95.78121
                199.51935 104.37638 198.91052 113.12915Z
                """,
            fitScale = 1.134706f,
            fitTx = -0.7217f,
            fitTy = 2.9555f,
            left = 3.2942f,
            top = 0f,
            right = 225.2467f,
            bottom = 228.5409f,
            anchorX = 111.22f,
            anchorY = 116.58f,
            anchorScale = 0.791f,
        ),
        "circle" to Body(
            id = "circle",
            name = "Circle",
            path =
                """
                M200 100C200 155.22847 155.22847 200 100 200C44.77153 200 0 155.22847 0 100C0 44.77153 44.77153 0
                100 0C155.22847 0 200 44.77153 200 100Z
                """,
            fitScale = 1.142705f,
            fitTx = 0f,
            fitTy = 0f,
            left = 0f,
            top = 0f,
            right = 228.541f,
            bottom = 228.541f,
            anchorX = 113.82f,
            anchorY = 110.27f,
            anchorScale = 0.791f,
        ),
        "squircle" to Body(
            id = "squircle",
            name = "Squircle",
            path =
                """
                M50 0C83.33333 0 116.66667 0 150 0C177.61424 0 200 22.38576 200 50C200 83.33333 200 116.66667 200
                150C200 177.61424 177.61424 200 150 200C116.66667 200 83.33333 200 50 200C22.38576 200 0 177.61424 0
                150C0 116.66667 0 83.33333 0 50C0 22.38576 22.38576 0 50 0Z
                """,
            fitScale = 1.142705f,
            fitTx = 0f,
            fitTy = 0f,
            left = 0f,
            top = 0f,
            right = 228.541f,
            bottom = 228.541f,
            anchorX = 111.78f,
            anchorY = 111.79f,
            anchorScale = 0.791f,
        ),
        "capsule" to Body(
            id = "capsule",
            name = "Capsule",
            path =
                """
                M100 0C141.42136 0 175 33.57864 175 75C175 91.66667 175 108.33333 175 125C175 166.42136 141.42136
                200 100 200C58.57864 200 25 166.42136 25 125C25 108.33333 25 91.66667 25 75C25 33.57864 58.57864 0
                100 0Z
                """,
            fitScale = 1.142705f,
            fitTx = 0f,
            fitTy = 0f,
            left = 28.5676f,
            top = 0f,
            right = 199.9734f,
            bottom = 228.541f,
            anchorX = 113.82f,
            anchorY = 131.68f,
            anchorScale = 0.791f,
        ),
        "drop" to Body(
            id = "drop",
            name = "Drop",
            path =
                """
                M100 3C160.84 78.2235 178 103.298 178 119C178 162.07821 143.07821 197 100 197C56.92179 197 22
                162.07821 22 119C22 103.298 39.16 78.2235 100 3Z
                """,
            fitScale = 1.178046f,
            fitTx = -3.5341f,
            fitTy = -3.5341f,
            left = 22.3829f,
            top = 0f,
            right = 206.1581f,
            bottom = 228.541f,
            anchorX = 112.47f,
            anchorY = 138.8f,
            anchorScale = 0.791f,
        ),
        "shield" to Body(
            id = "shield",
            name = "Shield",
            path = "M50 14C60 18 72 18 82 16Q86 16 86 20L86 46C86 64 72 78 54 86.5Q50 88.5 46 86.5C28 78 14 64 14 46L14 20Q14 16 18 16C28 18 40 18 50 14Z",
            fitScale = 2.28541f,
            fitTx = 0f,
            fitTy = 0f,
            left = 32f,
            top = 32f,
            right = 196f,
            bottom = 200f,
            anchorX = 50f * 2.28541f,
            anchorY = 42f * 2.28541f,
            anchorScale = 0.791f,
        ),
        "hexagon" to Body(
            id = "hexagon",
            name = "Hexagon",
            path =
                """
                M94.90777 4.94C98.30259 2.98 101.69741 2.98 105.09223 4.94C129.98757 19.31333 154.88292 33.68667
                179.77826 48.06C183.17308 50.02 184.87049 52.96 184.87049 56.88C184.87049 85.62667 184.87049
                114.37333 184.87049 143.12C184.87049 147.04 183.17308 149.98 179.77826 151.94C154.88292 166.31333
                129.98757 180.68667 105.09223 195.06C101.69741 197.02 98.30259 197.02 94.90777 195.06C70.01243
                180.68667 45.11708 166.31333 20.22174 151.94C16.82692 149.98 15.12951 147.04 15.12951
                143.12C15.12951 114.37333 15.12951 85.62667 15.12951 56.88C15.12951 52.96 16.82692 50.02 20.22174
                48.06C45.11708 33.68667 70.01243 19.31333 94.90777 4.94Z
                """,
            fitScale = 1.183782f,
            fitTx = -4.1077f,
            fitTy = -4.1077f,
            left = 13.8023f,
            top = 0f,
            right = 214.7387f,
            bottom = 228.541f,
            anchorX = 112.26f,
            anchorY = 110.7f,
            anchorScale = 0.791f,
        ),
        "diamond" to Body(
            id = "diamond",
            name = "Diamond",
            path =
                """
                M94.12 7.88C98.04 3.96 101.96 3.96 105.88 7.88C134.62667 36.62667 163.37333 65.37333 192.12
                94.12C196.04 98.04 196.04 101.96 192.12 105.88C163.37333 134.62667 134.62667 163.37333 105.88
                192.12C101.96 196.04 98.04 196.04 94.12 192.12C65.37333 163.37333 36.62667 134.62667 7.88
                105.88C3.96 101.96 3.96 98.04 7.88 94.12C36.62667 65.37333 65.37333 36.62667 94.12 7.88Z
                """,
            fitScale = 1.202088f,
            fitTx = -5.9383f,
            fitTy = -5.9383f,
            left = 0f,
            top = 0f,
            right = 228.541f,
            bottom = 228.541f,
            anchorX = 112.53f,
            anchorY = 109.95f,
            anchorScale = 0.791f,
        ),
        "star" to Body(
            id = "star",
            name = "Star",
            path = "M53.7 17.95L62 31.2Q64.1 34.6 68 35.6L83.1 39.3Q89.9 41 85.4 46.4L75.4 58.3Q72.8 61.4 73.1 65.4L74.2 81Q74.7 88 68.2 85.4L53.7 79.5Q50 78 46.3 79.5L31.8 85.4Q25.3 88 25.8 81L26.9 65.4Q27.2 61.4 24.6 58.3L14.6 46.4Q10.1 41 16.9 39.3L32 35.6Q35.9 34.6 38 31.2L46.3 17.95Q50 12 53.7 17.95Z",
            fitScale = 2.28541f,
            fitTx = 0f,
            fitTy = 0f,
            left = 34f,
            top = 34f,
            right = 194f,
            bottom = 196f,
            anchorX = 50f * 2.28541f,
            anchorY = 52f * 2.28541f,
            anchorScale = 0.791f,
        ),
        objBody(
            id = "obj-controller",
            name = "Controller",
            path = "M28 22C38 20 44 23 50 23C56 23 62 20 72 22C84 24 90 34 91 48C92 62 91 76 82 80C75 83 69 78 66 72C63 67 58 66 50 66C42 66 37 67 34 72C31 78 25 83 18 80C9 76 8 62 9 48C10 34 16 24 28 22Z",
            eyeX = 50f,
            eyeY = 42f,
            eyeScale = 1.05f,
        ),
        objBody(
            id = "obj-barbell",
            name = "Barbell",
            path = "M12 41H12A4 4 0 0 1 16 45V55A4 4 0 0 1 12 59H12A4 4 0 0 1 8 55V45A4 4 0 0 1 12 41ZM18 29H18A4 4 0 0 1 22 33V67A4 4 0 0 1 18 71H18A4 4 0 0 1 14 67V33A4 4 0 0 1 18 29ZM26 17H26A5 5 0 0 1 31 22V78A5 5 0 0 1 26 83H26A5 5 0 0 1 21 78V22A5 5 0 0 1 26 17ZM38 33H62A10 10 0 0 1 72 43V57A10 10 0 0 1 62 67H38A10 10 0 0 1 28 57V43A10 10 0 0 1 38 33ZM74 17H74A5 5 0 0 1 79 22V78A5 5 0 0 1 74 83H74A5 5 0 0 1 69 78V22A5 5 0 0 1 74 17ZM82 29H82A4 4 0 0 1 86 33V67A4 4 0 0 1 82 71H82A4 4 0 0 1 78 67V33A4 4 0 0 1 82 29ZM88 41H88A4 4 0 0 1 92 45V55A4 4 0 0 1 88 59H88A4 4 0 0 1 84 55V45A4 4 0 0 1 88 41Z",
            eyeX = 50f,
            eyeY = 50f,
            eyeScale = 1.05f,
        ),
        objBody(
            id = "obj-mug",
            name = "Mug",
            path = "M22 20H62C67 20 70 23 70 28V72C70 80 64 86 56 86H28C20 86 14 80 14 72V28C14 23 17 20 22 20ZM68 36C80 34 87 42 87 53C87 64 80 72 68 70ZM69 45L69 61C75.5 62 79 58.5 79 53C79 47.5 76 44 69 45Z",
            eyeX = 42f,
            eyeY = 49f,
            eyeScale = 1.15f,
        ),
        objBody(
            id = "obj-lightbulb",
            name = "Lightbulb",
            path = "M36 72V66C36 60 18 55 18 40A32 32 0 0 1 82 40C82 55 64 60 64 66V72ZM36 68H64V77A4 4 0 0 1 60 81H40A4 4 0 0 1 36 77ZM43 78H57V84A4 4 0 0 1 53 88H47A4 4 0 0 1 43 84Z",
            eyeX = 50f,
            eyeY = 40f,
            eyeScale = 1.2f,
        ),
        objBody(
            id = "obj-chat",
            name = "Chat",
            path = "M28 14H72C82 14 90 22 90 32V54C90 64 82 72 72 72H42L25 86C23.5 87.3 21.5 86 22.3 84L27 71.5C17 70 10 63 10 54V32C10 22 18 14 28 14Z",
            eyeX = 50f,
            eyeY = 42f,
            eyeScale = 1.25f,
        ),
        objBody(
            id = "obj-sprout",
            name = "Sprout",
            path = "M49.5 19H50.5A3 3 0 0 1 53.5 22V46H46.5V22A3 3 0 0 1 49.5 19ZM49 38C36 41 22.5 36 17.6 23.4A1.4 1.4 0 0 1 18.4 21.6C29 17.5 41.5 21.5 49 34ZM51 30C57 14.5 72 8.5 82.6 11.8A1.4 1.4 0 0 1 83.5 13.4C80.5 27.5 66 35.5 51 34ZM24 44H76A4 4 0 0 1 80 48V54A4 4 0 0 1 76 58H24A4 4 0 0 1 20 54V48A4 4 0 0 1 24 44ZM24 56H76L71 84C70.4 87.5 68 90 64.5 90H35.5C32 90 29.6 87.5 29 84Z",
            eyeX = 50f,
            eyeY = 71f,
            eyeScale = 1.05f,
        ),
        objBody(
            id = "obj-watering-can",
            name = "Watering Can",
            path = "M32 38H62C68 38 71 41 72 47L74 76C74.5 82 70 86 64 86H30C24 86 19.5 82 20 76L22 47C23 41 26 38 32 38ZM23 63C14 63 8.5 57 8.5 48C8.5 37 13 30.5 19 30.5C25 30.5 28.5 34 30 39.5L26 52ZM23.5 42C22 38 20 36 17.5 36C15 36 14 41 14 48C14 54 16 57.5 22 58L23.5 47ZM69 66C75 61 78 55 80 46.5L88 49.5C85 62 80 73 72 81ZM78.7 43A7 4.5 25 0 1 91.3 49A7 4.5 25 0 1 78.7 43Z",
            eyeX = 47f,
            eyeY = 61f,
            eyeScale = 1.15f,
        ),
        objBody(
            id = "obj-book",
            name = "Book",
            path = "M12 32C12 29 14 27 17 26C30 21.5 42 23 50 31C58 23 70 21.5 83 26C86 27 88 29 88 32V64H89C90.7 64 92 65.3 92 67V75C92 77 90.5 78 88.5 77.5C76 75 60 76 50 84C40 76 24 75 11.5 77.5C9.5 78 8 77 8 75V67C8 65.3 9.3 64 11 64H12Z",
            eyeX = 50f,
            eyeY = 51f,
            eyeScale = 1.1f,
        ),
        objBody(
            id = "obj-brain",
            name = "Brain",
            path = "M14 50C10 42 14 32 22 30C24 21 34 17 41 21C46 15 56 15 61 20C68 16 78 20 79 28C87 30 91 39 88 47C92 54 89 64 81 66C80 71 76 74 71 73C67 75 64 74 62 72C61 74 61 76 61.5 78C62 81 59 82.5 57 81.5C55.5 80.5 55 78 54 76C53 74 50 72.5 47 72.5C42 74 38 72 36 70C30 73 20 71 18 64C12 62 10 56 14 50Z",
            eyeX = 50f,
            eyeY = 45f,
            eyeScale = 1.15f,
        ),
        objBody(
            id = "obj-bull",
            name = "Bull",
            path = "M40 28L60 28C70 28 76 36 76 48L76 62C76 74 66 84 50 84C34 84 24 74 24 62L24 48C24 36 30 28 40 28ZM32 40C22 38 15 32 15 24C15 18 18 13 22 10C25 8 28 10 27 13C25 18 24 22 28 26C31 29 36 30 42 30ZM58 30C64 30 69 29 72 26C76 22 75 18 73 13C72 10 75 8 78 10C82 13 85 18 85 24C85 32 78 38 68 40ZM29 55C23 56 17 55 12 52C9 50 8 47 10 45C14 41 22 40 28 42ZM72 42C78 40 86 41 90 45C92 47 91 50 88 52C83 55 77 56 71 55Z",
            eyeX = 50f,
            eyeY = 52f,
            eyeScale = 1.15f,
        ),
        objBody(
            id = "obj-bunny",
            name = "Bunny",
            path = "M50 40C68 40 80 50 80 64C80 78 68 86 50 86C32 86 20 78 20 64C20 50 32 40 50 40ZM30 46C26 36 24 24 26 16C28 10 34 10 37 15C40 22 42 34 42 44ZM58 44C58 34 61 22 66 15C69 10 76 11 76 17C76 25 74 36 70 46Z",
            eyeX = 50f,
            eyeY = 62f,
            eyeScale = 1.15f,
        ),
        objBody(
            id = "obj-camera",
            name = "Camera",
            path = "M17 34H20V31C20 29 21 28 23 28H27C29 28 30 29 30 31V34H36L40 23C41 21 42 20 44 20H56C58 20 59 21 60 23L64 34H83C87.5 34 91 37.5 91 42V72C91 76.5 87.5 80 83 80H17C12.5 80 9 76.5 9 72V42C9 37.5 12.5 34 17 34Z",
            eyeX = 50f,
            eyeY = 54f,
            eyeScale = 1.1f,
        ),
        objBody(
            id = "obj-cat",
            name = "Cat",
            path = "M50 23C68 23 82 30 82 45C82 58 68 65 50 65C32 65 18 58 18 45C18 30 32 23 50 23ZM24 42C21 32 20 22 22 15C23 11 26 10 29 12C34 16 39 21 44 28L36 42ZM64 42L56 28C61 21 66 16 71 12C74 10 77 11 78 15C80 22 79 32 76 42ZM38 56L62 56C70 56 74 66 74 76C74 83 70 86 63 86L37 86C30 86 26 83 26 76C26 66 30 56 38 56ZM70 72C77 74 81 70 80 64C79 60 81 57 84 58C87 59 88.5 63 88 68C87 77 80 83 70 81Z",
            eyeX = 50f,
            eyeY = 43f,
            eyeScale = 1.1f,
        ),
        objBody(
            id = "obj-cloud",
            name = "Cloud",
            path = "M24 76C14 76 9 69 9 61C9 52 15 46 23 45.5C25 33 36 24 49 24C61 24 70 31 73 41C83 41 91 49 91 59C91 69 83 76 74 76Z",
            eyeX = 50f,
            eyeY = 54f,
            eyeScale = 1.15f,
        ),
        objBody(
            id = "obj-egg",
            name = "Egg",
            path = "M50 10C66 10 82 34 82 58C82 76 68 88 50 88C32 88 18 76 18 58C18 34 34 10 50 10Z",
            eyeX = 50f,
            eyeY = 54f,
            eyeScale = 1.2f,
        ),
        objBody(
            id = "obj-ghost",
            name = "Ghost",
            path = "M24 50C24 28 35 12 50 12C65 12 76 28 76 50L77 80C77 85 73 88 68 88C63 88 61 84 59 81C57 84 54 88 50 88C46 88 43 84 41 81C39 84 37 88 32 88C27 88 23 85 23 80Z",
            eyeX = 50f,
            eyeY = 42f,
            eyeScale = 1.15f,
        ),
        objBody(
            id = "obj-magnifier",
            name = "Magnifier",
            path = "M41 12A29 29 0 0 1 64.44 58.08L68.50 62.13A8 8 0 0 1 75.65 64.33L87.67 76.36A8 8 0 0 1 76.36 87.67L64.33 75.65A8 8 0 0 1 62.13 68.50L58.08 64.44A29 29 0 1 1 41 12Z",
            eyeX = 41f,
            eyeY = 40f,
            eyeScale = 1.15f,
        ),
        objBody(
            id = "obj-paint-brush",
            name = "Paint Brush",
            path = "M77.2 8.5C80.3 8.7 82.3 10.2 83.4 13.1C84 14.5 83.3 16.2 82.3 17.6L65.9 40.8L56.2 33.7L73.2 11C74.2 9.6 75.6 8.5 77.2 8.5ZM55.4 26.8L72.8 39.4C74.2 40.4 74.5 42.2 73.5 43.6L66.6 53C65.6 54.4 63.8 54.7 62.4 53.7L45.1 41C43.7 40 43.4 38.2 44.4 36.8L51.2 27.4C52.2 26 54 25.8 55.4 26.8ZM48.4 38.7L63.7 49.8C67.9 57.1 66.8 65.9 61.8 72.9C54.7 82.6 41.2 86.6 25.2 85.1C22.2 85 20 82.9 21 79.9C24.6 71.4 21.1 57.1 28.2 47.4C33.3 40.4 40.8 37.4 48.4 38.7Z",
            eyeX = 44f,
            eyeY = 59f,
            eyeScale = 1.05f,
        ),
        objBody(
            id = "obj-palette",
            name = "Palette",
            path = "M46 18C70 16 90 28 90 48C90 68 74 84 52 84C42 84 36 80 34 74C32 68 36 64 32 60C28 56 22 62 16 58C10 54 10 46 12 40C16 26 30 19 46 18ZM21 44A5 5 0 1 0 31 44A5 5 0 1 0 21 44Z",
            eyeX = 58f,
            eyeY = 46f,
            eyeScale = 1.15f,
        ),
        objBody(
            id = "obj-rocket",
            name = "Rocket",
            path = "M46 10C48 8.5 52 8.5 54 10C64 17 71 29 71 44V72H29V44C29 29 36 17 46 10ZM29 56H71C80 61 86 70 86 80C86 84 83 86 79 85L72 83H28L21 85C17 86 14 84 14 80C14 70 20 61 29 56ZM42 80H58C59 86 55 90 50 92C45 90 41 86 42 80Z",
            eyeX = 50f,
            eyeY = 46f,
            eyeScale = 1.05f,
        ),
        objBody(
            id = "obj-witch-hat",
            name = "Witch Hat",
            path = "M50 72C72 72 92 75 92 80C92 85 72 87 50 87C28 87 8 85 8 80C8 75 28 72 50 72ZM37 30L63 30Q68 30 68.8 35L77.5 76Q78 80 74 80L26 80Q22 80 22.5 76L31.2 35Q32 30 37 30ZM30.56 38C33 26.5 40 18 52 14C62 10.5 72 9 81 11A3.2 3.2 0 0 1 81 17.4C74 18 69.5 24.5 68.1 31.5L69.44 38Z",
            eyeX = 50f,
            eyeY = 54f,
            eyeScale = 1.05f,
        ),
        "obj-terminal" to Body(
            id = "obj-terminal",
            name = "Terminal",
            path =
                """
                M28 24C76 24 124 24 172 24C187.46397 24 200 36.53603 200 52C200 84 200 116 200 148C200
                163.46397 187.46397 176 172 176C124 176 76 176 28 176C12.53603 176 0 163.46397 0 148C0 116 0
                84 0 52C0 36.53603 12.53603 24 28 24Z
                """,
            fitScale = 1.08f,
            fitTx = 0f,
            fitTy = 0f,
            left = 0f,
            top = 24f,
            right = 216f,
            bottom = 190f,
            anchorX = 108f,
            anchorY = 108f,
            anchorScale = 0.72f,
        ),
        "obj-globe" to Body(
            id = "obj-globe",
            name = "Globe",
            path =
                """
                M200 100C200 155.22847 155.22847 200 100 200C44.77153 200 0 155.22847 0 100C0 44.77153 44.77153 0
                100 0C155.22847 0 200 44.77153 200 100Z
                """,
            fitScale = 1.142705f,
            fitTx = 0f,
            fitTy = 0f,
            left = 0f,
            top = 0f,
            right = 228.541f,
            bottom = 228.541f,
            anchorX = 113.82f,
            anchorY = 110.27f,
            anchorScale = 0.791f,
        ),
    )

    private fun objBody(
        id: String,
        name: String,
        path: String,
        eyeX: Float,
        eyeY: Float,
        eyeScale: Float,
    ): Pair<String, Body> {
        val scale = 2.28541f
        val (left, top, right, bottom) = computeObjBounds(path, scale)
        return id to Body(
            id = id,
            name = name,
            path = path,
            fitScale = scale,
            fitTx = 0f,
            fitTy = 0f,
            left = left,
            top = top,
            right = right,
            bottom = bottom,
            anchorX = eyeX * scale,
            anchorY = eyeY * scale,
            anchorScale = 0.72f * eyeScale,
        )
    }

    private fun computeObjBounds(path: String, scale: Float): FloatArray {
        val tokens = Regex("[A-Za-z]|[-+]?(?:\\d*\\.\\d+|\\d+)(?:[eE][-+]?\\d+)?")
            .findAll(path)
            .map { it.value }
            .toList()
        var minX = Float.POSITIVE_INFINITY
        var minY = Float.POSITIVE_INFINITY
        var maxX = Float.NEGATIVE_INFINITY
        var maxY = Float.NEGATIVE_INFINITY
        fun record(x: Float, y: Float) {
            if (x < minX) minX = x
            if (y < minY) minY = y
            if (x > maxX) maxX = x
            if (y > maxY) maxY = y
        }
        var cmd = ' '
        var i = 0
        var cx = 0f
        var cy = 0f
        while (i < tokens.size) {
            val t = tokens[i]
            if (t.length == 1 && t[0].isLetter()) {
                cmd = t[0]
                i++
                continue
            }
            when (cmd) {
                'M', 'L', 'T' -> if (i + 1 < tokens.size) {
                    cx = tokens[i].toFloat(); cy = tokens[i + 1].toFloat(); record(cx, cy); i += 2
                } else i++
                'm', 'l', 't' -> if (i + 1 < tokens.size) {
                    cx += tokens[i].toFloat(); cy += tokens[i + 1].toFloat(); record(cx, cy); i += 2
                } else i++
                'H' -> { cx = tokens[i].toFloat(); record(cx, cy); i++ }
                'h' -> { cx += tokens[i].toFloat(); record(cx, cy); i++ }
                'V' -> { cy = tokens[i].toFloat(); record(cx, cy); i++ }
                'v' -> { cy += tokens[i].toFloat(); record(cx, cy); i++ }
                'C' -> if (i + 5 < tokens.size) {
                    record(tokens[i].toFloat(), tokens[i + 1].toFloat())
                    record(tokens[i + 2].toFloat(), tokens[i + 3].toFloat())
                    cx = tokens[i + 4].toFloat(); cy = tokens[i + 5].toFloat(); record(cx, cy); i += 6
                } else i++
                'Q', 'S' -> if (i + 3 < tokens.size) {
                    record(tokens[i].toFloat(), tokens[i + 1].toFloat())
                    cx = tokens[i + 2].toFloat(); cy = tokens[i + 3].toFloat(); record(cx, cy); i += 4
                } else i++
                'A' -> if (i + 6 < tokens.size) {
                    cx = tokens[i + 5].toFloat(); cy = tokens[i + 6].toFloat(); record(cx, cy); i += 7
                } else i++
                else -> i++
            }
        }
        return if (minX.isFinite() && minY.isFinite() && maxX > minX && maxY > minY) {
            floatArrayOf(minX * scale, minY * scale, maxX * scale, maxY * scale)
        } else {
            floatArrayOf(18f, 18f, 210f, 210f)
        }
    }

    /**
     * Looks up a body by id, falling back to [DEFAULT_ID] for anything unrecognised
     * (including a null id, e.g. an untrusted persisted or streamed value).
     */
    fun body(id: String?): Body = id?.let { all[it] } ?: all.getValue(DEFAULT_ID)
}
