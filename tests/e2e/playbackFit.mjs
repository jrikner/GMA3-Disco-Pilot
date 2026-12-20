import assert from 'node:assert/strict'

// Overflow hidden would also fail here. Check the content bounds of every
// visible playback section, as well as each control relative to its panel.
export async function assertPlaybackFits(page) {
  const result=await page.getByLabel('Audio input',{exact:true}).evaluate(input=>{
    const dashboard=input.closest('section').parentElement
    const panels=[...dashboard.querySelectorAll(':scope > section')]
    const issues=[]
    const check=(el,name)=>{
      if(el.scrollWidth>el.clientWidth+1 || el.scrollHeight>el.clientHeight+1)
        issues.push([name,el.clientWidth,el.clientHeight,el.scrollWidth,el.scrollHeight])
    }
    check(dashboard,'Playback screen')
    for(const panel of panels) {
      const title=panel.querySelector('h2')?.innerText
      check(panel,title)
      const bounds=panel.getBoundingClientRect()
      for(const ctrl of panel.querySelectorAll('button,select,input,[role=meter]')){
        if(ctrl.closest('[popover],dialog') || !ctrl.getClientRects().length)continue
        const rect=ctrl.getBoundingClientRect()
        if(rect.top<bounds.top-1 || rect.bottom>bounds.bottom+1 ||
          rect.left<bounds.left-1 || rect.right>bounds.right+1)
          issues.push([title,ctrl.getAttribute('aria-label')||ctrl.innerText,'outside panel'])
      }
    }
    return {count:panels.length,issues}
  })
  assert.equal(result.count,6)
  assert.deepEqual(result.issues,[])
}
