// Original illustration for the demo journal. Draw once, including the water reflection.
export function landscape() {
  const canvas = document.createElement('canvas')
  const w = canvas.width = 1800, h = canvas.height = 480, shore = 313
  const c = canvas.getContext('2d')
  let seed = 987
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  function gradient(top, bottom, ...colors) {
    const g = c.createLinearGradient(0, top, 0, bottom)
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color))
    return g
  }
  function poly(color, points) {
    c.fillStyle = color
    c.beginPath()
    for (const [x,y] of points) c.lineTo(x,y)
    c.closePath()
    c.fill()
  }
  c.fillStyle = gradient(0,shore,'#89bcd8','#daeaeb','#ffdeaf')
  c.fillRect(0,0,w,h)
  const glow = c.createRadialGradient(685,151,25,685,151,519)
  glow.addColorStop(0,'#fff3ce')
  glow.addColorStop(1,'#ffefda00')
  c.fillStyle = glow
  c.fillRect(0,0,w,h)
  c.beginPath()
  c.arc(685,145,48,0,Math.PI*2)
  c.fillStyle = '#fffef2'
  c.fill()
  function ridge(points, a, b, jitter, light) {
    const trace = []
    function segment(x,y,u,v,noise) {
      if (u-x<3) { trace.push([x,y]);return }
      const m = (x+u)/2, n=(y+v)/2+(random()-.5)*noise
      segment(x,y,m,n,noise*.64)
      segment(m,n,u,v,noise*.64)
    }
    for(let i=1;i<points.length;i++) segment(...points[i-1],...points[i],jitter)
    trace.push(points.at(-1))
    poly(gradient(Math.min(...points.map(p=>p[1])),shore,a,b),[...trace,[w,shore],[0,shore]])
    if (light) for(let i=7;i<trace.length;i+=3) {
      const [x,y] = trace[i]
      if (trace[i-6][1] > y && y<195) {
        const drop = (205-y)*random()*.75
        poly(light,[...trace.slice(i-5,i+1),[x-drop*.86,y+drop*.78],[x-drop*1.59,y+drop]])
      }
    }
  }
  ridge([[0,88],[260,75],[515,183],[596,156],[750,224],[923,153],[994,176],[1130,93],[1180,126],[1270,59],[1550,195],[1800,143]],'#86abc5','#ffebcc',42,'#fff8e584')
  ridge([[0,108],[370,141],[641,243],[831,207],[970,179],[1094,127],[1176,178],[1364,86],[1680,160],[1800,120]],'#517f9f','#d4e2dd',38,'#fffee250')
  ridge([[0,77],[172,98],[361,176],[453,184],[568,222],[846,280],[985,253],[1167,214],[1307,175],[1460,201],[1700,130],[1800,72]],'#35698a','#b3d3ce',27)
  ridge([[0,85],[369,217],[687,287],[819,294],[1085,268],[1325,239],[1493,183],[1800,114]],'#275877','#79a8af',19)
  function pine(x,y,size,color) {
    const width=size*(.071+random()*.09)
    const branches = [[x,y-size]]
    for(let side of [1,-1]) {
      let half=[]
      for(let j=1;j<=12;j++){
        const r = j/12, dx=width*side*r**.7
        half.push([x+dx*(.65+random()*.6),y-size+r*size*.95],[x+dx*.36,y-size+r*size*.85])
      }
      branches.push(...(side===1?half:half.reverse()))
    }
    poly(color,branches)
    c.fillStyle=color
    c.fillRect(x-size*.009,y-size*.5,size*.018,size*.5)
  }
  for (const [side,extent,rise,max,color] of [[1,790,65,50,'#548892'],[-1,897,87,49,'#457b85'],[1,581,59,117,'#276370'],[-1,684,64,99,'#286070'],[1,368,41,209,'#174659'],[-1,449,50,165,'#144658']]) {
    const points=[]
    const edge=side===1?0:w
    for(let i=0;i<=extent;i+=2) {
      const r=1-i/extent,x=edge+side*i,y=shore-rise*r**1.4+Math.sin(i/42)*7*r
      points.push([x,y])
      pine(x,y+2,(.13+random()**2)*max*r**.83+4,color)
    }
    poly(color,[...points,[edge,shore]])
  }
  c.fillStyle=gradient(shore,h,'#b2d7d0','#5ea2ad','#28677e')
  c.fillRect(0,shore,w,h-shore)
  for(let y=shore;y<h;y++) {
    const d=y-shore
    c.globalAlpha=.77-d*.002
    const offset=(random()-.5)*(d*.46+4)
    c.drawImage(canvas,0,shore-1-d,w,1,offset,y,w,1)
    c.globalAlpha=.35
    c.fillStyle='#fffae1'
    for(let j=0;j<6;j++) c.fillRect(random()*w,y,random()*55,random()*1.2)
    c.fillRect(682+(random()-.5)*(d+20),y,random()*35,1.5)
  }
  c.globalAlpha=1
  for (let [x,y,s] of [[784,95,1],[813,77,.74],[835,89,.6],[876,68,.48],[856,54,.59]]) {
    c.strokeStyle='#35586c'
    c.lineWidth=2.3*s
    c.beginPath()
    c.moveTo(x-11*s,y-6*s)
    c.quadraticCurveTo(x-5*s,y-6*s,x,y)
    c.quadraticCurveTo(x+4*s,y-7*s,x+12*s,y-8*s)
    c.stroke()
  }
  poly('#26556580',[[966,393],[1055,391],[1032,398],[975,395]])
  poly('#a83b1d',[[952,374],[1066,374],[1043,390],[973,390]])
  poly('#ff8841',[[952,374],[1001,378],[1066,374],[1052,383],[962,381]])
  poly('#183a48',[[992,377],[996,354],[1007,354],[1014,378]])
  c.fillStyle='#203747'
  c.beginPath(); c.arc(1001,348,7,0,Math.PI*2); c.fill()
  poly('#552f26',[[1000,360],[1003,357],[1036,388],[1031,390]])
  for (const [x,y,size] of [[21,384,358],[93,358,244],[143,358,156],[1759,388,308],[1794,394,396],[1696,360,195]]) pine(x,y,size,'#123749')
  poly('#123749',[[0,339],[141,347],[230,379],[365,409],[428,433],[563,480],[0,480]])
  poly('#123749',[[1800,337],[1690,340],[1576,389],[1460,402],[1323,480],[1800,480]])
  const pixels=c.getImageData(0,0,w,h)
  for(let i=0;i<pixels.data.length;i+=4){
    const n=(random()-.5)*9
    for(let j=0;j<3;j++) pixels.data[i+j]+=n
  }
  c.putImageData(pixels,0,0)
  return canvas.toDataURL('image/jpeg',.94)
}
