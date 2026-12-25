import { useEffect, useState } from "react";
import { LANDING_WORDMARKS_PATH, landingWordmarksResponseSchema } from "@shared/landingContent";
import { useLandingContent } from "@/lib/landingLocale";

/**
 * The hero's wordmark slot (owner concept, Dec 7 2026): one authentic company wordmark at a time in a fixed
 * 340x92 box under the h1 (154-234px wide, 64px tall on phones), finishing its sentence. With a pasted job link
 * (LANDING-link-first, D-508 (2)) it holds that link's company instead: its wordmark when the link's own domain
 * proved one of the four, otherwise the company's name as text. Without a link it rotates only the wordmarks whose
 * company has a verified referrer today (LANDING-hero-referrer-presence, D-592), holding the neutral text "the
 * company you want to join" until the presence read answers or when none are present. The box never changes height.
 * Decorative only: aria-hidden, the h1's own visually hidden text says the same. The four symbol defs ship
 * inline so the slot and the prerendered snapshot share them; the globe asset carries its own copy. Initial
 * HTML shows the neutral text (no unpausable loop and no company without a referrer); rotation starts only after
 * mount and only while the page's motion state is running (LandingMotionToggle sets
 * documentElement.dataset.landingMotion, honoring reduced motion and data saver).
 */
export const LANDING_WORDMARK_SYMBOLS = `<symbol id="sw-logo-stripe" viewBox="54 36 360.02 149.84" fill="currentColor"><g> <path d="M414,113.4c0-25.6-12.4-45.8-36.1-45.8c-23.8,0-38.2,20.2-38.2,45.6c0,30.1,17,45.3,41.4,45.3 c11.9,0,20.9-2.7,27.7-6.5v-20c-6.8,3.4-14.6,5.5-24.5,5.5c-9.7,0-18.3-3.4-19.4-15.2h48.9C413.8,121,414,115.8,414,113.4z M364.6,103.9c0-11.3,6.9-16,13.2-16c6.1,0,12.6,4.7,12.6,16H364.6z"></path> <path d="M301.1,67.6c-9.8,0-16.1,4.6-19.6,7.8l-1.3-6.2h-22v116.6l25-5.3l0.1-28.3c3.6,2.6,8.9,6.3,17.7,6.3 c17.9,0,34.2-14.4,34.2-46.1C335.1,83.4,318.6,67.6,301.1,67.6z M295.1,136.5c-5.9,0-9.4-2.1-11.8-4.7l-0.1-37.1 c2.6-2.9,6.2-4.9,11.9-4.9c9.1,0,15.4,10.2,15.4,23.3C310.5,126.5,304.3,136.5,295.1,136.5z"></path> <polygon points="223.8,61.7 248.9,56.3 248.9,36 223.8,41.3 "></polygon> <rect x="223.8" y="69.3" width="25.1" height="87.5"></rect> <path d="M196.9,76.7l-1.6-7.4h-21.6v87.5h25V97.5c5.9-7.7,15.9-6.3,19-5.2v-23C214.5,68.1,202.8,65.9,196.9,76.7z"></path> <path d="M146.9,47.6l-24.4,5.2l-0.1,80.1c0,14.8,11.1,25.7,25.9,25.7c8.2,0,14.2-1.5,17.5-3.3V135 c-3.2,1.3-19,5.9-19-8.9V90.6h19V69.3h-19L146.9,47.6z"></path> <path d="M79.3,94.7c0-3.9,3.2-5.4,8.5-5.4c7.6,0,17.2,2.3,24.8,6.4V72.2c-8.3-3.3-16.5-4.6-24.8-4.6 C67.5,67.6,54,78.2,54,95.9c0,27.6,38,23.2,38,35.1c0,4.6-4,6.1-9.6,6.1c-8.3,0-18.9-3.4-27.3-8v23.8c9.3,4,18.7,5.7,27.3,5.7 c20.8,0,35.1-10.3,35.1-28.2C117.4,100.6,79.3,105.9,79.3,94.7z"></path> </g></symbol><symbol id="sw-logo-openai" viewBox="0 0 1180 320" fill="currentColor"><path d="m367.44 153.84c0 52.32 33.6 88.8 80.16 88.8s80.16-36.48 80.16-88.8-33.6-88.8-80.16-88.8-80.16 36.48-80.16 88.8zm129.6 0c0 37.44-20.4 61.68-49.44 61.68s-49.44-24.24-49.44-61.68 20.4-61.68 49.44-61.68 49.44 24.24 49.44 61.68z"/><path d="m614.27 242.64c35.28 0 55.44-29.76 55.44-65.52s-20.16-65.52-55.44-65.52c-16.32 0-28.32 6.48-36.24 15.84v-13.44h-28.8v169.2h28.8v-56.4c7.92 9.36 19.92 15.84 36.24 15.84zm-36.96-69.12c0-23.76 13.44-36.72 31.2-36.72 20.88 0 32.16 16.32 32.16 40.32s-11.28 40.32-32.16 40.32c-17.76 0-31.2-13.2-31.2-36.48z"/><path d="m747.65 242.64c25.2 0 45.12-13.2 54-35.28l-24.72-9.36c-3.84 12.96-15.12 20.16-29.28 20.16-18.48 0-31.44-13.2-33.6-34.8h88.32v-9.6c0-34.56-19.44-62.16-55.92-62.16s-60 28.56-60 65.52c0 38.88 25.2 65.52 61.2 65.52zm-1.44-106.8c18.24 0 26.88 12 27.12 25.92h-57.84c4.32-17.04 15.84-25.92 30.72-25.92z"/><path d="m823.98 240h28.8v-73.92c0-18 13.2-27.6 26.16-27.6 15.84 0 22.08 11.28 22.08 26.88v74.64h28.8v-83.04c0-27.12-15.84-45.36-42.24-45.36-16.32 0-27.6 7.44-34.8 15.84v-13.44h-28.8z"/><path d="m1014.17 67.68-65.28 172.32h30.48l14.64-39.36h74.4l14.88 39.36h30.96l-65.28-172.32zm16.8 34.08 27.36 72h-54.24z"/><path d="m1163.69 68.18h-30.72v172.32h30.72z"/><path d="m297.06 130.97c7.26-21.79 4.76-45.66-6.85-65.48-17.46-30.4-52.56-46.04-86.84-38.68-15.25-17.18-37.16-26.95-60.13-26.81-35.04-.08-66.13 22.48-76.91 55.82-22.51 4.61-41.94 18.7-53.31 38.67-17.59 30.32-13.58 68.54 9.92 94.54-7.26 21.79-4.76 45.66 6.85 65.48 17.46 30.4 52.56 46.04 86.84 38.68 15.24 17.18 37.16 26.95 60.13 26.8 35.06.09 66.16-22.49 76.94-55.86 22.51-4.61 41.94-18.7 53.31-38.67 17.57-30.32 13.55-68.51-9.94-94.51zm-120.28 168.11c-14.03.02-27.62-4.89-38.39-13.88.49-.26 1.34-.73 1.89-1.07l63.72-36.8c3.26-1.85 5.26-5.32 5.24-9.07v-89.83l26.93 15.55c.29.14.48.42.52.74v74.39c-.04 33.08-26.83 59.9-59.91 59.97zm-128.84-55.03c-7.03-12.14-9.56-26.37-7.15-40.18.47.28 1.3.79 1.89 1.13l63.72 36.8c3.23 1.89 7.23 1.89 10.47 0l77.79-44.92v31.1c.02.32-.13.63-.38.83l-64.41 37.19c-28.69 16.52-65.33 6.7-81.92-21.95zm-16.77-139.09c7-12.16 18.05-21.46 31.21-26.29 0 .55-.03 1.52-.03 2.2v73.61c-.02 3.74 1.98 7.21 5.23 9.06l77.79 44.91-26.93 15.55c-.27.18-.61.21-.91.08l-64.42-37.22c-28.63-16.58-38.45-53.21-21.95-81.89zm221.26 51.49-77.79-44.92 26.93-15.54c.27-.18.61-.21.91-.08l64.42 37.19c28.68 16.57 38.51 53.26 21.94 81.94-7.01 12.14-18.05 21.44-31.2 26.28v-75.81c.03-3.74-1.96-7.2-5.2-9.06zm26.8-40.34c-.47-.29-1.3-.79-1.89-1.13l-63.72-36.8c-3.23-1.89-7.23-1.89-10.47 0l-77.79 44.92v-31.1c-.02-.32.13-.63.38-.83l64.41-37.16c28.69-16.55 65.37-6.7 81.91 22 6.99 12.12 9.52 26.31 7.15 40.1zm-168.51 55.43-26.94-15.55c-.29-.14-.48-.42-.52-.74v-74.39c.02-33.12 26.89-59.96 60.01-59.94 14.01 0 27.57 4.92 38.34 13.88-.49.26-1.33.73-1.89 1.07l-63.72 36.8c-3.26 1.85-5.26 5.31-5.24 9.06l-.04 89.79zm14.63-31.54 34.65-20.01 34.65 20v40.01l-34.65 20-34.65-20z"/></symbol><symbol id="sw-logo-coinbase" viewBox="0 0 1101.64 196.79" fill="currentColor"><path d="M222.34,54.94c-40.02,0-71.29,30.38-71.29,71.05s30.48,70.79,71.29,70.79c40.81,0,71.82-30.64,71.82-71.05 C294.16,85.58,263.68,54.94,222.34,54.94z M222.61,167.47c-22.79,0-39.49-17.7-39.49-41.47c0-24.04,16.43-41.73,39.22-41.73 c23.06,0,39.75,17.96,39.75,41.73S245.4,167.47,222.61,167.47z M302.9,85.85h19.88v108.3h31.8V57.58H302.9V85.85z M71.02,84.26 c16.7,0,29.95,10.3,34.98,25.62h33.66c-6.1-32.75-33.13-54.94-68.37-54.94C31.27,54.94,0,85.32,0,126s30.48,70.79,71.29,70.79 c34.45,0,62.01-22.19,68.11-55.21H106c-4.77,15.32-18.02,25.89-34.72,25.89c-23.06,0-39.22-17.7-39.22-41.47 C32.07,101.96,47.97,84.26,71.02,84.26z M907.12,112.79l-23.32-3.43c-11.13-1.58-19.08-5.28-19.08-14 c0-9.51,10.34-14.26,24.38-14.26c15.37,0,25.18,6.6,27.3,17.43h30.74c-3.45-27.47-24.65-43.58-57.24-43.58 c-33.66,0-55.92,17.17-55.92,41.47c0,23.24,14.58,36.72,43.99,40.94l23.32,3.43c11.4,1.58,17.76,6.08,17.76,14.53 c0,10.83-11.13,15.32-26.5,15.32c-18.82,0-29.42-7.66-31.01-19.28h-31.27c2.92,26.68,23.85,45.43,62.01,45.43 c34.72,0,57.77-15.85,57.77-43.06C950.05,129.43,933.36,116.75,907.12,112.79z M338.68,1.32c-11.66,0-20.41,8.45-20.41,20.07 s8.74,20.07,20.41,20.07c11.66,0,20.41-8.45,20.41-20.07S350.34,1.32,338.68,1.32z M805.36,104.34c0-29.58-18.02-49.39-56.18-49.39 c-36.04,0-56.18,18.23-60.16,46.23h31.54c1.59-10.83,10.07-19.81,28.09-19.81c16.17,0,24.12,7.13,24.12,15.85 c0,11.36-14.58,14.26-32.6,16.11c-24.38,2.64-54.59,11.09-54.59,42.79c0,24.57,18.29,40.41,47.44,40.41 c22.79,0,37.1-9.51,44.26-24.57c1.06,13.47,11.13,22.19,25.18,22.19h18.55v-28.26h-15.64V104.34z M774.09,138.68 c0,18.23-15.9,31.7-35.25,31.7c-11.93,0-22-5.02-22-15.58c0-13.47,16.17-17.17,31.01-18.75c14.31-1.32,22.26-4.49,26.24-10.57 V138.68z M605.28,54.94c-17.76,0-32.6,7.4-43.2,19.81V0h-31.8v194.15h31.27v-17.96c10.6,12.94,25.71,20.6,43.73,20.6 c38.16,0,67.05-30.11,67.05-70.79S642.91,54.94,605.28,54.94z M600.51,167.47c-22.79,0-39.49-17.7-39.49-41.47 s16.96-41.73,39.75-41.73c23.06,0,39.22,17.7,39.22,41.73C639.99,149.77,623.3,167.47,600.51,167.47z M454.22,54.94 c-20.67,0-34.19,8.45-42.14,20.34v-17.7h-31.54v136.56h31.8v-74.22c0-20.87,13.25-35.66,32.86-35.66c18.29,0,29.68,12.94,29.68,31.7 v78.19h31.8v-80.56C506.69,79.24,488.94,54.94,454.22,54.94z M1101.64,121.51c0-39.09-28.62-66.56-67.05-66.56 c-40.81,0-70.76,30.64-70.76,71.05c0,42.53,32.07,70.79,71.29,70.79c33.13,0,59.1-19.55,65.72-47.28h-33.13 c-4.77,12.15-16.43,19.02-32.07,19.02c-20.41,0-35.78-12.68-39.22-34.87h105.21V121.51z M998.28,110.94 c5.04-19.02,19.35-28.26,35.78-28.26c18.02,0,31.8,10.3,34.98,28.26H998.28z"/></symbol><symbol id="sw-logo-pinterest" viewBox="0 0 826.1333 209.02667" fill="currentColor"><defs id="sw-pinterest-defs6"><clipPath id="sw-pinterest-clipPath20" clipPathUnits="userSpaceOnUse"><path id="sw-pinterest-path18" d="m0 1567.7v-1567.7h6196v1567.7z"/></clipPath></defs><g id="sw-pinterest-g10" transform="matrix(1.3333 0 0 -1.3333 0 209.03)"><g id="sw-pinterest-g12" transform="scale(.1)"><g id="sw-pinterest-g14"><g id="sw-pinterest-g16" fill="currentColor" clip-path="url(#sw-pinterest-clipPath20)"><path id="sw-pinterest-path22" d="m3239.3 821.31c65.61 0 88.38-39.801 88.38-87.278 0-80.433-62.35-129.46-159.89-129.46-34.93 0-83.55 8.309-112.49 17.887 12.11 73.922 59.56 198.85 184 198.85m1409.6 0c60 0 88.42-39.801 88.42-87.278 0-80.433-62.25-129.46-159.7-129.46-35.1 0-83.75 8.309-112.5 17.887 12.03 73.922 65.59 198.85 183.78 198.85m1336.3-6.707h150.31c20.63 0 32.74 8.336 37.24 27.5 6.74 27.742 18.76 76.062 22.24 89.203 4.42 17.261-5.62 30.457-24.68 30.457h-148.46c10.67 42.448 52.34 180.63 52.34 270.6 0 179.65-152.62 332.45-369.25 332.45-244.42 0-403.6-164.04-403.6-394.97 0-67.41 25.13-145.81 56.4-194.67-13 0.922-26.44 1.355-40.28 1.355-185.82 0-302.87-100.88-302.87-247.6 0-137.66 108.58-191.11 210.68-226.75 90.75-31.602 174.28-46.371 174.28-117.22 0-47.781-45.93-75.852-135.84-75.852-106.82 0-165.59 50.282-180.41 69.332 10.04 7.957 25.02 26.93 25.02 58.481 0 44.078-30.86 80.047-88.41 80.047-48.75 0-89.91-39.719-100.28-91.938-78.1-63.961-163.44-105.47-284.33-105.47-119.39 0-181.23 62.089-181.23 193.91 27.99-8.469 100.8-18.731 148.87-18.731 201.78 0 339.25 91.672 339.25 275.37 0 98.703-86.65 202.35-258.13 202.35h-0.49c-225.53 0-351.68-142.84-406.95-299.97-15.45 3.778-30.92 7.387-46.5 10.864 12.43 34.796 21.36 75.246 21.36 119.85 0 77.746-48.07 169.26-176.69 169.26-89.59 0-174.58-58.582-233.46-146.54 14.6 57.359 24.3 95.473 25.06 97.941 3.72 15.039-2.58 31.817-25.9 31.817h-132.04c-18.68 0-32.09-6.571-37.52-28.149-3.5-14.172-48.81-192.06-93.08-365.36-27.66-108.04-171.48-242.61-352.44-242.61-119.25 0-180.9 66.101-180.9 198.04 31.16-12.301 100.66-22.864 148.54-22.864 210.03 0 339.41 91.672 339.41 275.37 0 98.703-86.65 202.35-258.02 202.35h-0.52c-253.87 0-409.42-197.27-435.91-420.91-10.97-92.973-89.4-220.56-174.47-220.56-41.43 0-64.58 25.953-64.58 70.203 0 38.137 26.84 131.39 56.35 248.5 9.86 39.035 24.79 98.703 41.4 164.91h138.26c20.41 0 32.46 8.336 37.11 27.5 6.64 27.742 18.7 76.062 22.15 89.203 4.56 17.261-5.54 30.457-24.76 30.457h-136s62.51 249.39 64.01 255.8c6.1 25.38-15.18 39.99-37.33 35.29 0 0-104.94-20.49-124.49-24.62-19.47-3.85-34.67-14.66-41.86-42.92-0.87-3.5-55.6-223.55-55.6-223.55h-108.85c-20.66 0-32.61-8.473-37.19-27.664-6.73-27.606-18.92-75.981-22.32-89.121-4.5-17.266 5.62-30.375 24.81-30.375h106.88c-0.73-3.176-38.55-147.11-69.17-276.05-14.36-62.11-62.65-207.15-141.73-207.15-47.18 0-67.1 23.864-67.1 74.954 0 80.457 79.12 281.91 79.12 373.23 0 122.08-65.44 192.88-199.65 192.88-84.67 0-172.27-54.672-209.49-102.61 0 0 11.24 39.144 15.25 54.344 4 15.964-4.61 31.492-25.46 31.492h-131.17c-28.04 0-35.64-14.875-39.69-31.246-1.73-6.649-48.94-192.28-94.25-370.46-31.16-122.05-106.49-224.01-187.09-224.01-41.59 0-59.97 26.059-59.97 70.359 0 38.141 24.54 132.26 54.11 249.37 35.8 142.27 67.29 259.46 70.74 273.28 4.4 17.562-3.45 32.711-26.01 32.711h-131.98c-23.86 0-32.58-12.434-37.52-29.914 0 0-37.19-140.48-76.52-297.14-28.48-113.63-60.02-229.41-60.02-283.68 0-97.132 43.48-170.2 163.36-170.2 92.35 0 165.57 46.91 221.38 106.68-8.17-32.41-13.41-52.902-14.01-54.891-4.78-18.57 1.01-34.769 22.86-34.769h135.03c23.48 0 32.49 9.359 37.4 29.886 4.67 19.493 105.58 416.31 105.58 416.31 26.73 106.63 92.56 177.21 185.48 177.21 43.93 0 82.07-29.207 77.56-85.676-4.91-62.379-79.86-286.18-79.86-384.34 0-74.269 27.47-170.42 167.3-170.42 95.47 0 165.75 45.742 216.68 104.67 18.62-62.648 68.22-104.67 159.02-104.67 150.94 0 241.96 89.582 295.3 179.43 44.49-104.45 148.38-179.43 300.78-179.43 155.28 0 275.48 65.453 360.64 154.46-15.31-59.988-25.69-100.77-26.61-104.16-4.88-18.699 3.34-33.578 25.38-33.578h133.7c18.19 0 31.3 9.391 36 28.75 2.33 9.34 21.71 84.019 49.07 190.07 52.15 202.87 135.95 413.41 261.86 413.41 44.46 0 62.76-24.757 62.76-63.984 0-18.379-5.35-34.231-10.1-42.973-61.02 12.188-110.13-17.859-110.13-83.121 0-42.512 44.74-81.117 105.03-81.117 46.12 0 84.29 11.238 114.66 31.766 28.34-5.891 58.8-12.461 89.5-19.496-4.66-30.508-7.03-60.532-7.03-88.821 0-162.96 122.35-301.21 330.75-301.21 163.45 0 268.07 54.813 366.29 136.38 46.55-76.121 164.12-137.58 318.23-137.58 211.09 0 331 109.89 331 254.96 0 131.44-107.91 179.79-219.18 219.99-90.4 32.629-165.84 50.41-165.84 114.32 0 52.496 41.32 76.359 111.95 76.359 45.85 0 80.11-9.773 98.68-14.93 18.24-45.715 55.92-96.207 120.29-96.207 54.48 0 78.93 43 78.93 82.742 0 113.04-188.14 124.82-188.14 367.27 0 150.63 85.18 274.85 261.9 274.85 122.7 0 202.92-77.77 202.92-203.27 0-103.56-62.9-287.86-62.9-287.86h-106.74c-20.47 0-32.57-8.473-37.24-27.664-6.73-27.606-18.79-75.981-22.32-89.121-4.39-17.266 5.54-30.375 24.92-30.375h104.16s-107.71-397.42-107.71-469.66c0-97.132 54.7-170.09 174.41-170.09 169.56 0 275.48 109.99 321.57 270.21 3.45 12.429-3.47 22.421-16.09 22.421h-64.58c-12.9 0-20.5-7.269-23.68-19.839-14.62-56.871-50.78-116.65-122.04-116.65-41.43 0-64.61 25.953-64.61 70.203 0 38.137 25.3 127.56 56.41 248.5 14.76 57.523 41.15 164.91 41.15 164.91"/><path id="sw-pinterest-path24" d="m1568.6 1163.8c-4.75-69.82-63.19-126.48-130.54-126.48-67.3 0-118.12 56.66-113.31 126.48 4.89 69.71 63.25 126.28 130.44 126.28 67.48 0 118.11-56.57 113.41-126.28"/><path id="sw-pinterest-path26" d="m628.11 1567.7c-410.31 0-628.11-275.3-628.11-575.4 0-139.34 74.164-312.94 192.93-368.18 18.078-8.414 27.632-4.722 31.73 12.649 3.18 13.25 19.278 77.718 26.442 107.82 2.363 9.609 1.195 17.863-6.649 27.363-39.09 47.453-70.582 135.19-70.582 216.85 0 209.62 158.75 412.46 429.16 412.46 233.67 0 397.07-159.05 397.07-386.67 0-257.21-129.68-435.32-298.75-435.32-93.356 0-163.23 77.042-140.84 171.86 26.902 112.93 78.781 235 78.781 316.39 0 73.13-39.203 134-120.32 134-95.363 0-172.05-98.71-172.05-230.96 0-84.18 28.504-141.05 28.504-141.05s-94.172-398.45-111.38-472.61c-29.36-125.86 3.84-329.78 6.77-347.59 1.49-9.56 12.11-12.79 18.11-4.7514 9.26 12.351 122.83 182.67 154.95 305.83 11.4 44.44 59.07 225.99 59.07 225.99 31.16-59.13 121.56-109.13 217.9-109.13 286.69 0 493.38 263.78 493.38 591.3 0 314.13-256.28 549.14-586.11 549.14"/></g></g></g></g></symbol>`;

const HOLD_MS = 2500;
const TRANSITION_MS = 220;

/** The company a pasted job link is for, as the slot shows it (LANDING-link-first, D-508 (2)). */
export type SlotCompany = {
  label: string;
  /** One of the landing's illustrative companies, only when the link's own domain proved it. */
  logo: string | null;
  /** False for a stand-in ("that company"), which is set quieter. */
  known: boolean;
};

/** A longer name steps down a size rather than being cut off. */
const fit = (name: string) => (name.length <= 14 ? "" : name.length <= 20 ? " sw-fit-md" : " sw-fit-sm");

const WORDMARKS_STALE_MS = 60_000;
type WordmarkPresenceCache = { slugs: readonly string[]; fetchedAt: number };
let wordmarkCache: WordmarkPresenceCache | null = null;
let wordmarkRequest: Promise<readonly string[] | null> | null = null;
let wordmarkGeneration = 0;

/** Test-only reset of the module-level 60 s presence cache (same pattern as setDeviceNativeForTests). */
export function resetLandingWordmarksCacheForTests(): void {
  wordmarkCache = null;
  wordmarkRequest = null;
  wordmarkGeneration += 1;
}

async function readLandingWordmarks(): Promise<readonly string[] | null> {
  if (typeof fetch !== "function") return null;
  try {
    const response = await fetch(LANDING_WORDMARKS_PATH, { method: "GET", credentials: "omit", headers: { Accept: "application/json" } });
    if (!response?.ok) return null;
    const parsed = landingWordmarksResponseSchema.safeParse(await response.json());
    if (!parsed.success) return null;
    return parsed.data.wordmarks.filter(item => item.present).map(item => item.slug);
  } catch {
    return null;
  }
}

/**
 * The hero wordmarks whose company has a verified referrer today (LANDING-hero-referrer-presence, D-592).
 * Null until the read answers, and on failure, so the slot holds its neutral text and never guesses a company.
 * Fetched once per mount with no retry; a successful answer is kept for 60 s and shared across mounts.
 */
export function useLandingWordmarks(): readonly string[] | null {
  const fresh = wordmarkCache !== null && Date.now() - wordmarkCache.fetchedAt < WORDMARKS_STALE_MS ? wordmarkCache.slugs : null;
  const [present, setPresent] = useState<readonly string[] | null>(fresh);
  useEffect(() => {
    const cached = wordmarkCache !== null && Date.now() - wordmarkCache.fetchedAt < WORDMARKS_STALE_MS ? wordmarkCache.slugs : null;
    if (cached !== null) { setPresent(cached); return undefined; }
    const generation = wordmarkGeneration;
    let alive = true;
    const request = wordmarkRequest ?? (wordmarkRequest = readLandingWordmarks());
    void request.then(slugs => {
      if (generation === wordmarkGeneration) {
        wordmarkRequest = null;
        if (slugs !== null) wordmarkCache = { slugs, fetchedAt: Date.now() };
      }
      if (alive && generation === wordmarkGeneration) setPresent(slugs ?? []);
    });
    return () => { alive = false; };
  }, []);
  return present;
}

export function HeroLogoSlot({ company = null, present = null, islandId }: { company?: SlotCompany | null; present?: readonly string[] | null; islandId?: string }) {
  const { global: copy } = useLandingContent();
  const wordmarks: readonly string[] = copy.wordmarks;
  const rotating = present === null ? [] : present.filter(slug => wordmarks.includes(slug));
  const [turn, setTurn] = useState(0);
  const holding = company !== null;
  useEffect(() => {
    // A pasted link holds the slot on its own company; nothing turns behind it.
    if (holding || rotating.length === 0) return undefined;
    const timer = window.setInterval(() => {
      const root = document.documentElement;
      if (root.dataset.landingMotion !== "running" || root.dataset.landingAway) return;
      setTurn(value => (value + 1) % rotating.length);
    }, HOLD_MS + TRANSITION_MS);
    return () => window.clearInterval(timer);
  }, [holding, rotating.length]);
  // With a link: its wordmark when the hero has one for that proven company, otherwise its name in the heading's own type.
  // Without one: rotate only present wordmarks; before the read answers or when none are present, hold the neutral text.
  const shown = company === null
    ? rotating.length > 0 ? rotating[turn % rotating.length] ?? null : null
    : company.logo !== null && wordmarks.includes(company.logo) ? company.logo : null;
  const name = shown !== null ? null : company !== null ? company.label : copy.slotNeutralCompany;
  return (
    <span aria-hidden="true" data-testid="hero-logo-slot" data-shown={name ?? shown ?? ""} className="sw-company-slot" id={islandId}>
      <svg className="sw-symbols" focusable="false" dangerouslySetInnerHTML={{ __html: `<defs>${LANDING_WORDMARK_SYMBOLS}</defs>` }} />
      {wordmarks.map(slug => (
        <svg key={slug} className={`sw-company-wordmark${shown === slug ? " sw-active" : ""}`} data-company={slug} focusable="false"><use href={`#sw-logo-${slug}`} /></svg>
      ))}
      {name !== null ? <span key={name} className={`sw-company-name${company?.known ? "" : " sw-company-name-quiet"}${fit(name)}`} data-testid="hero-company-name">{name}</span> : null}
    </span>
  );
}
