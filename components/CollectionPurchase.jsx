import React from 'react';
import { BringBackButton } from './Archived';
import { T } from '../lib/theme';

export default function CollectionPurchase({ product, onAdd }) {
  return <>
    <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,marginTop:12,flexWrap:'wrap'}}>
      <div style={{fontSize:13,lineHeight:1.5,minWidth:0}}>
        <span>${product.price}{product.originalPrice > product.price && <s style={{color:T.soft,marginLeft:6}}>${product.originalPrice}</s>}</span>
        {product.size && <span style={{display:'block',fontSize:12,color:T.soft}}>{product.size}</span>}
      </div>
      {!product.archived && <button type="button" aria-label={`Add ${product.name} to cart`} title={`Add ${product.name} to cart`} onClick={onAdd} style={{flex:'1 0 100%',width:'100%',minHeight:44,borderRadius:999,border:`1px solid ${T.line}`,background:'transparent',color:T.ink,display:'flex',alignItems:'center',justifyContent:'center',gap:10,fontSize:12,fontWeight:600,lineHeight:1,fontFamily:T.sans,cursor:'pointer',padding:'0 12px'}} >Add to bag <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" style={{display:'block'}}><path d="M7 2v10M2 7h10" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" /></svg></button>}
    </div>
    {product.archived && <BringBackButton product={product} style={{marginTop:12,textAlign:'left'}} />}
  </>;
}
