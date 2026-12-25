const l=globalThis;function t(n){const e=l.__swExplore;if(!e)return null;if(Date.now()-e.at>3e4)return l.__swExplore=void 0,null;const o=e[n];return o?(delete e[n],!e.companies&&!e.location&&(l.__swExplore=void 0),o.catch(()=>null)):null}export{t};
//# sourceMappingURL=explorePrefetch-CNJXXqfV.js.map
