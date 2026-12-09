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

  it('普通仓库名不误判', () => {
    expect(parseRepoAddress('image-bed')).toBeNull();
    expect(parseRepoAddress('')).toBeNull();
  });
});
