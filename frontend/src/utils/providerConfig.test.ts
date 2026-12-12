import { describe, expect, it } from 'vitest';
import { parseRepoAddress } from './providerConfig';

describe('parseRepoAddress', () => {
  it('解析完整的 GitHub 仓库地址', () => {
    expect(parseRepoAddress('https://github.com/lucius/image-bed')).toEqual({
      owner: 'lucius',
      repo: 'image-bed',
    });
  });

  it('解析带 .git 后缀与末尾路径的仓库地址', () => {
    expect(parseRepoAddress('https://github.com/lucius/image-bed.git')).toEqual({
      owner: 'lucius',
      repo: 'image-bed',
    });
    expect(parseRepoAddress('git@github.com:lucius/image-bed.git')).toEqual({
      owner: 'lucius',
      repo: 'image-bed',
    });
  });

  it('解析 owner/repo 简写', () => {
    expect(parseRepoAddress('lucius/image-bed')).toEqual({
      owner: 'lucius',
      repo: 'image-bed',
    });
  });

  it('清理首尾空白并拒绝纯空白输入', () => {
    expect(parseRepoAddress('  lucius/image-bed  ')).toEqual({
      owner: 'lucius',
      repo: 'image-bed',
    });
    expect(parseRepoAddress('   ')).toBeNull();
  });

  it('兼容 GitHub 地址中的连续分隔符', () => {
    expect(parseRepoAddress('https://github.com//lucius/image-bed')).toEqual({
      owner: 'lucius',
      repo: 'image-bed',
    });
  });

  it('只移除末尾的 .git 后缀', () => {
    expect(parseRepoAddress('https://github.com/lucius/image-bed.git.foo')).toEqual({
      owner: 'lucius',
      repo: 'image-bed.git.foo',
    });
  });

  it('普通仓库名与包含额外前后缀的输入不误判', () => {
    expect(parseRepoAddress('image-bed')).toBeNull();
    expect(parseRepoAddress('')).toBeNull();
    expect(parseRepoAddress('prefix lucius/image-bed')).toBeNull();
    expect(parseRepoAddress('lucius/image-bed/suffix')).toBeNull();
  });
});
