'use client';
import {useRef} from 'react';
import {useVirtualizer} from '@tanstack/react-virtual';
export default function PeopleRows<T>({rows,children}:{rows:T[];children:(row:T)=>React.ReactNode}){
  const parent=useRef<HTMLDivElement>(null);
  // eslint-disable-next-line react-hooks/incompatible-library -- keep the mutable virtualizer local to this component
  const list=useVirtualizer({count:rows.length,getScrollElement:()=>parent.current,estimateSize:()=>76,overscan:5,enabled:rows.length>40});
  if(rows.length<=40)return <>{rows.map(children)}</>;
  return <div ref={parent} style={{overflowY:'auto',maxHeight:'60vh'}}>
    <div style={{position:'relative',height:list.getTotalSize()}}>
      {list.getVirtualItems().map(item=><div key={item.key} ref={list.measureElement} data-index={item.index}
        style={{position:'absolute',top:0,width:'100%',transform:'translateY('+item.start+'px)'}}>
        {children(rows[item.index])}
      </div>)}
    </div>
  </div>
}
