"use client";

// One place to register GSAP plugins. Since GSAP 3.13 every plugin ships free in the
// main package, so SplitText, DrawSVG, MorphSVG and the rest need no extra install.
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import { DrawSVGPlugin } from "gsap/DrawSVGPlugin";
import { MorphSVGPlugin } from "gsap/MorphSVGPlugin";
import { MotionPathPlugin } from "gsap/MotionPathPlugin";
import { CustomEase } from "gsap/CustomEase";
import { Flip } from "gsap/Flip";

let registered = false;

if (typeof window !== "undefined" && !registered) {
  gsap.registerPlugin(
    useGSAP,
    ScrollTrigger,
    SplitText,
    DrawSVGPlugin,
    MorphSVGPlugin,
    MotionPathPlugin,
    CustomEase,
    Flip,
  );
  // The house ease: fast out, soft landing.
  CustomEase.create("alonq", "0.22, 1, 0.36, 1");
  gsap.defaults({ ease: "alonq", duration: 0.8 });
  registered = true;
}

export { gsap, useGSAP, ScrollTrigger, SplitText, DrawSVGPlugin, MorphSVGPlugin, MotionPathPlugin, Flip };

/** Run animations only when the user hasn't asked for reduced motion. */
export const motionOK = "(prefers-reduced-motion: no-preference)";
