const s=140,t=e=>e.replace(/\s+/g," ").trim();function i(e){return e.map(t).filter(Boolean).join(`
`)}function r(e){const n=(e??"").split(/\r?\n/).map(t).filter(Boolean);return n.length<=3?[n[0]??"",n[1]??"",n[2]??""]:[n[0],n[1],n.slice(2).join(" ")]}function a(e){return e.flatMap((n,o)=>t(n).length>140?[o]:[])}export{s as W,i as c,a as o,r as s};
//# sourceMappingURL=whyMe-DW0GGKhX.js.map
